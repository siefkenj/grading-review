import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { buildModel, exportGrading } from "../src/model";
import { isEdited, originalRubric, proposedRubric, rubricFile, rubricInUse } from "../src/rubric-model";
import { awaitingReply, parseFeedback, type Feedback } from "../src/formats";
import { aiInstructions } from "../src/instructions";

const script = fs.readFileSync(path.join(__dirname, "fixtures", "ai-grading.js"), "utf8");
const example = () => JSON.parse(script.slice(script.indexOf("(") + 1, script.lastIndexOf(")")));
const q2 = (m: ReturnType<typeof buildModel>) => m.questions.find((q) => q.number === "2")!;
const g2 = (data: any) => data.grading.questions.find((q: any) => q.number === "2");
const q2data = (data: any) => data.questions.find((q: any) => q.number === "2");

describe("buildModel", () => {
    it("reads the example: groups, the answer in no group, scores", () => {
        const m = buildModel(example());
        const q = q2(m);
        expect([q.graded, !!q.rubricStage]).toEqual([true, true]);
        expect(q.answers).toHaveLength(20);
        expect(q.mode).toBe("groups+comments");
        expect(q.groups.map((g) => [g.title, g.answers.length, g.score])).toEqual([
            ["2", 13, 5],
            ["4 (the base, not the exponent)", 3, 0],
            ["Unevaluated expression", 3, 3],
            ["1/4", 1, 0],
        ]);
        expect(q.ungrouped).toEqual([]);
        const doubtful = m.answer("2/5817166")!;
        expect([doubtful.gradeFrom, doubtful.score, doubtful.group?.title]).toEqual(["group", 3, "Unevaluated expression"]);
        expect(doubtful.doubts.length).toBeGreaterThan(0);
    });

    it("checks the grading against the question's rubric, items not in the PDF's rubric included", () => {
        const q = q2(buildModel(example()));
        expect(q.problems.filter((p) => p.severity === "error")).toEqual([]);
    });

    it("reports what the upload tool would refuse", () => {
        const data = example();
        g2(data).groups[0].grade.rubric_items = ["Corect"];
        g2(data).groups[0].extra = 1;
        const problems = q2(buildModel(data)).problems;
        const errors = problems.filter((p) => p.severity === "error");
        expect(errors.map((e) => e.text)).toEqual(expect.arrayContaining([expect.stringContaining('no rubric item described "Corect"')]));
        // A key the format doesn't know is ignored, with a warning.
        expect(problems.filter((p) => p.severity === "warning").map((e) => e.text)).toEqual(expect.arrayContaining([expect.stringContaining('Unknown key "extra", ignored')]));
    });

    it("leaves a transcription piece without a box undrawn, and reports only a wrong box", () => {
        const data = example();
        const answer = q2data(data).answers.find((a: any) => a.submission === 5817160);
        answer.transcription = { verbatim: "Chosen: positive\n$$x^3$$", confidence: 0.9, pieces: [{ text: "Chosen: positive" }, { text: "$$x^3$$", box: [0.2, 0.1, 0.4, 0.5] }] };
        const drawn = () => q2(buildModel(data)).problems.filter((p) => p.text.includes("can't be drawn"));
        expect(drawn()).toEqual([]);
        answer.transcription.pieces[1].box = [0.4, 0.1, 0.2, 0.5];
        expect(drawn().map((p) => p.text)).toEqual([expect.stringContaining("1 of its transcription")]);
    });

    it("changes an answer's fingerprint when its grading changes", () => {
        const data = example();
        const before = buildModel(data).answer("2/5817160")!.fingerprint;
        g2(data).answers.push({ submission: 5817160, annotations: [{ kind: "note", text: "Neat.", at: [0.5, 0.5] }] });
        expect(buildModel(data).answer("2/5817160")!.fingerprint).not.toBe(before);
    });

    it("refuses what isn't ai-grading.js", () => {
        expect(() => buildModel({ format: "offline-grading" })).toThrow(/"format" must be "ai-grading-review"/);
    });
});

describe("rubric review", () => {
    it("reads a proposed rubric: numbers without the removed items, groups scored by it", () => {
        const q3 = buildModel(example()).questions.find((q) => q.number === "3")!;
        expect([q3.graded, !!q3.rubricStage]).toEqual([false, true]);
        const st = q3.rubricStage!;
        expect(st.items.map((i) => i.number)).toEqual([null, null, 1, 2, 3, 4]);
        expect(st.groups.map((g) => [g.group.title, g.grade.score, g.group.submissions.length])).toEqual([
            ["Right shape", 5, 9],
            ["Curvature reversed (like the cube root)", 3, 6],
            ["Parabola", 1, 3],
            ["Blank", 0, 2],
        ]);
        expect(st.borderline[0].suggestion!.score).toBe(5);
        expect(st.problems).toEqual([]);
        // Not marked yet, and that is no problem.
        expect(q3.problems.filter((p) => p.severity !== "note")).toEqual([]);
    });

    it("scores an assessed rubric under negative scoring, and reports what doesn't fit", () => {
        const data = example();
        const q1 = data.questions.find((q: any) => q.number === "1");
        q1.rubric_review.groups[0].rubric_items.push("Nonexistent");
        q1.rubric_review.groups[1].submissions.push(5817160);
        const st = buildModel(data).questions.find((q) => q.number === "1")!.rubricStage!;
        expect(st.groups.map((g) => g.grade.score)).toEqual([2, 1, 1, 0]);
        expect(st.problems).toEqual([expect.stringContaining("“Nonexistent”"), expect.stringContaining("Submission 5817160 is in two proposed groups")]);
    });

    it("rebuilds the PDF's rubric from the proposal: changed lines as they were, new ones left out, removed ones in", () => {
        const m = buildModel(example());
        const q1 = m.questions.find((q) => q.number === "1")!.rubricStage!;
        expect(originalRubric(q1).map((i) => [i.description, i.points, i.from])).toEqual([
            ["Correct", 0, 0],
            ["part marks", -1, 1],
        ]);
        const q3 = m.questions.find((q) => q.number === "3")!.rubricStage!;
        expect(originalRubric(q3).map((i) => i.description)).toEqual(["Correct", "Click here to replace this description."]);
    });

    it("tells the reviewer's rubric from the proposal, and exports it", () => {
        const m = buildModel(example());
        const st = m.questions.find((q) => q.number === "3")!.rubricStage!;
        const items = proposedRubric(st);
        expect(items.map((i) => i.from)).toEqual([2, 3, 4, 5]);
        expect(isEdited(st, items)).toBe(false);
        const edited = items.map((i, k) => (k === 0 ? { ...i, points: 0.5 } : i));
        expect(isEdited(st, edited)).toBe(true);
        const file = rubricFile(m.data, [{ question: "3", status: "approved", revision: 1, fingerprint: st.fingerprint, items: edited, edited: true }], ["3", "1"]);
        expect(file.questions.map((q) => [q.number, q.rubric.map((e) => (e.type === "item" ? e.points : null))])).toEqual([
            ["3", [0.5, 2, 2, 0]],
            ["1", [0, -1, -2]],
        ]);
        expect(file.assignment).toEqual({ course_id: 17541, assignment_id: 84276, title: "Mathematics Exam" });
    });
});

describe("grading style", () => {
    const errors = (data: any) => q2(buildModel(data)).problems.filter((p) => p.severity === "error").map((p) => p.text);
    it("never lets an answer in a group have a grade of its own", () => {
        const data = example();
        g2(data).answers.find((a: any) => a.submission === 5817166).grade = { rubric_items: ["Correct"] };
        expect(errors(data)).toEqual([expect.stringContaining("Submission 17 has a grade of its own in the group “Unevaluated expression”")]);
    });
    it("keeps every answer in a group, in a group style", () => {
        const data = example();
        const g = g2(data).groups.pop();
        g2(data).answers.find((a: any) => a.submission === 5817169).grade = g.grade;
        expect(errors(data)).toEqual([expect.stringContaining("every answer is in a group, but Submission 7 is graded by itself")]);
    });
    it("allows no comments on single answers with groups only, nor groups with individual grading", () => {
        const data = example();
        data.questions.find((q: any) => q.number === "2").mode = "groups";
        expect(errors(data)).toEqual([expect.stringContaining("Groups only: no answer has comments of its own")]);
        data.questions.find((q: any) => q.number === "2").mode = "individual";
        expect(errors(data)).toEqual([expect.stringContaining("Individual grading: no groups, but the grading has 4 groups")]);
    });
    it("reads the style the AI proposes", () => {
        const m = buildModel(example());
        expect(m.questions.map((q) => q.rubricStage?.mode)).toEqual(["groups", "groups+comments", "groups"]);
    });
});

describe("exportGrading", () => {
    it("keeps only approved answers, dropping emptied groups", () => {
        const m = buildModel(example());
        const keep = new Set([5817160, 5817169]);
        const out = exportGrading(m, (_q, s) => keep.has(s));
        expect(out.questions.find((q) => q.number === "2")!.groups!.map((g) => [g.title, g.answers.map((a) => a.submission)])).toEqual([
            ["2", [5817160]],
            ["1/4", [5817169]],
        ]);
        expect(out.questions.find((q) => q.number === "2")!.answers!.map((a) => a.submission)).toEqual([5817169]);
        expect(exportGrading(m, null)).toEqual(m.data.grading);
    });
});

describe("feedback", () => {
    const f: Feedback = { id: "f-1", created: "", revision: 1, status: "open", on: "answer", text: "x", followups: [] };
    it("waits for a reply to each message", () => {
        expect(awaitingReply(f, [])).toBe(true);
        expect(awaitingReply(f, [{ feedback: "f-1", seen: 1, status: "done", text: "ok" }])).toBe(false);
        const more = { ...f, followups: [{ created: "", text: "and?" }] };
        expect(awaitingReply(more, [{ feedback: "f-1", seen: 1, status: "done", text: "ok" }])).toBe(true);
        expect(awaitingReply({ ...f, status: "resolved" }, [])).toBe(false);
    });
    it("reads a saved file", () => {
        expect(parseFeedback(JSON.stringify({ format: "grading-feedback", feedback: [{ id: "a" }] })).feedback[0].followups).toEqual([]);
        expect(() => parseFeedback("{}")).toThrow(/Not a grading-feedback.json/);
    });
});

describe("aiInstructions", () => {
    it("has an example that is valid ai-grading.js", () => {
        const text = aiInstructions();
        const js = text.slice(text.indexOf("window.receiveAiGrading("), text.indexOf("```", text.indexOf("window.receiveAiGrading(")));
        const m = buildModel(JSON.parse(js.slice(js.indexOf("(") + 1, js.lastIndexOf(")"))));
        expect([...m.problems, ...m.questions.flatMap((q) => q.problems)].filter((p) => p.severity === "error")).toEqual([]);
    });
});

describe("what the review found", () => {
    it("shows a reply or question with no text as empty, rather than failing", () => {
        const data = example();
        data.replies = [{ feedback: "f-1", seen: 1, status: "done" }];
        q2data(data).questions_for_you = [{ id: 7, kind: "general" }];
        const m = buildModel(data);
        expect(m.data.replies![0].text).toBe("");
        expect(q2(m).review!.questions_for_you![0]).toMatchObject({ id: "7", text: "" });
    });

    it("sees a change of points as a change of the grading (an approval no longer holds)", () => {
        const data = example();
        const before = buildModel(data).answer("2/5817160")!.fingerprint;
        q2data(data).rubric.find((i: any) => i.description === "Correct").points = -1;
        expect(buildModel(data).answer("2/5817160")!.fingerprint).not.toBe(before);
    });

    it("ties the reviewer's edited rubric to the proposal again when the AI revises it", () => {
        const data = example();
        const st = buildModel(data).questions.find((q) => q.number === "3")!.rubricStage!;
        const mine = proposedRubric(st).map((i, k) => (k === 1 ? { ...i, points: 3 } : i));
        const decision = { question: "3", status: "draft" as const, revision: 1, fingerprint: st.fingerprint, items: mine, edited: true };
        // The AI puts a new item before the others.
        data.questions.find((q: any) => q.number === "3").rubric_review.items.splice(2, 0, { id: null, description: "Labels the axes", points: 0, status: "new" });
        const revised = buildModel(data).questions.find((q) => q.number === "3")!.rubricStage!;
        const { working, stale } = rubricInUse(revised, decision);
        expect(stale).toBe(true);
        expect(working.map((i) => [i.description.slice(0, 20), i.points, i.from])).toEqual([
            ["Passes through the o", 1, 3],
            ["Increasing: rises fr", 3, 4],
            ["Flattens at the orig", 2, 5],
            ["No graph", 0, 6],
        ]);
        // Not edited: the new proposal, as it is.
        expect(rubricInUse(revised, { ...decision, edited: false }).working).toEqual(proposedRubric(revised));
    });

    it("reports proposed groups titled alike", () => {
        const data = example();
        const groups = data.questions.find((q: any) => q.number === "3").rubric_review.groups;
        groups.push({ ...groups[0], title: "Right  Shape!", submissions: [] });
        const st = buildModel(data).questions.find((q) => q.number === "3")!.rubricStage!;
        expect(st.problems).toEqual(expect.arrayContaining([expect.stringContaining("titled alike")]));
    });
});
