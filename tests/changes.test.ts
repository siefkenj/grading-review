import { describe, expect, it } from "vitest";
import { answerChanges, changeLines, groupChanges, type AnswerSnapshot } from "../src/changes";

const answer = (patch: Partial<AnswerSnapshot> = {}): AnswerSnapshot => ({
    group: "Correct",
    items: [{ description: "Correct", points: 1 }],
    adjustment: null,
    comment: null,
    score: 1,
    annotations: [],
    ...patch,
});

describe("answerChanges", () => {
    it("says nothing changed when nothing did", () => {
        expect(answerChanges(answer(), answer())).toEqual([]);
    });

    it("says what changed in an answer's grading", () => {
        const after = answer({
            group: "Wrong",
            items: [{ description: "Incorrect", points: 0 }],
            comment: "See the definition.",
            score: 0,
            annotations: ["error: “Not a function”"],
        });
        expect(answerChanges(answer(), after)).toEqual([
            "Moved from the group “Correct” to “Wrong”",
            "Rubric item no longer applied: +1 “Correct”",
            "Rubric item now applied: 0 “Incorrect”",
            "Comment added: “See the definition.”",
            "Annotation added: error: “Not a function”",
            "Score: 1 → 0",
        ]);
    });
});

describe("groupChanges", () => {
    const name = (ref: number | string) => `“${ref}”`;
    it("says which answers came and went, and the grade's changes", () => {
        const before = { title: "A", rubric_items: [1], submissions: [10, { submission: 11, confidence: 0.9 }] };
        const after = { title: "A", rubric_items: [2], adjustment: -1, submissions: [{ submission: 11, confidence: 0.6 }, 12] };
        expect(groupChanges(before, after, name)).toEqual([
            "Rubric item no longer applied: “1”",
            "Rubric item now applied: “2”",
            "Point adjustment: 0 → −1",
            "Answers added: submission 12",
            "Answers taken out: submission 10",
            "The AI's confidence changed for 1 of its answers",
        ]);
    });
});

describe("changeLines", () => {
    it("explains an unknown or an unseen change", () => {
        expect(changeLines(null)[0]).toMatch(/isn't known/);
        expect(changeLines([])[0]).toMatch(/small things/);
        expect(changeLines(["x"])).toEqual(["x"]);
    });
});
