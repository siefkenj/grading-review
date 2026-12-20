/**
 * The rubric review, as the page shows it: the agent's proposed items (numbered as they
 * will be, the removed ones aside), the proposed groups and borderline answers with the grade each
 * gets by the proposed rubric, and the rubric the reviewer settles on (for the rubric file the
 * userscript's Rubric JSON tool uploads).
 */
import type { ItemRef } from "./grading/offline-format";
import { RUBRIC_FORMAT, RUBRIC_FORMAT_VERSION, type RubricFile } from "./grading/types";
import { fingerprint, GRADING_MODES, type AiGrading, type Borderline, type ProposedGroup, type ProposedItem, type ReviewQuestion, type RubricDecision, type RubricReview, type Snippet, type GradingMode } from "./formats";

export interface ProposedItemModel {
    /** Its index in `rubric_review.items`. */
    index: number;
    /** Its number in the rubric (from 1), null if it is to be removed. */
    number: number | null;
    item: ProposedItem;
    removed: boolean;
}

export interface ProposedGrade {
    items: ProposedItemModel[];
    unknown: string[];
    adjustment: number | null;
    score: number;
}

export interface RubricStageModel {
    review: RubricReview;
    /** The grading mode the AI proposes, if it gave a valid one. */
    mode: GradingMode | null;
    items: ProposedItemModel[];
    /** The items kept (not removed), in order. */
    active: ProposedItemModel[];
    /** The proposed groups, each with its answers (`members`) and the grade they get by the proposed rubric. */
    groups: { group: ProposedGroup; grade: ProposedGrade; members: { submission: number; confidence: number | null }[] }[];
    borderline: { b: Borderline; suggestion: ProposedGrade | null }[];
    /** The proposal in short: a decision on it holds while this stays the same. */
    fingerprint: string;
    problems: string[];
}

/** Two descriptions the same, but for their spacing: how a rubric item named by its description is found, everywhere. */
export const sameText = (a: string, b: string) => String(a).replace(/\s+/g, " ").trim() === String(b).replace(/\s+/g, " ").trim();
const same = sameText;
const tidy = (n: number) => Math.round(n * 1e6) / 1e6;

export function rubricStage(q: ReviewQuestion): RubricStageModel | null {
    const review = q.rubric_review;
    if (!review || !Array.isArray(review.items)) return null;
    const problems: string[] = [];
    let n = 0;
    const items: ProposedItemModel[] = review.items.map((item, index) => {
        const removed = item.status === "removed";
        return { index, number: removed ? null : ++n, item, removed };
    });
    const active = items.filter((i) => !i.removed);
    const find = (ref: ItemRef) => active.find((i) => (typeof ref === "number" ? i.item.id === ref : same(i.item.description, ref))) ?? null;
    const grade = (refs: ItemRef[] | undefined, adjustment: number | undefined): ProposedGrade => {
        const found = (refs ?? []).map(find);
        const chosen = found.filter((i): i is ProposedItemModel => i !== null);
        const total = (q.scoring === "negative" ? q.weight : 0) + chosen.reduce((s, i) => s + i.item.points, 0) + (adjustment ?? 0);
        return {
            items: chosen.sort((a, b) => a.number! - b.number!),
            unknown: (refs ?? []).filter((_, k) => !found[k]).map(String),
            adjustment: adjustment ?? null,
            score: tidy(Math.min(q.weight, Math.max(0, total))),
        };
    };
    const answers = new Set((q.answers ?? []).map((a) => a.submission));
    const checkSnippet = (s: Snippet, where: string) => {
        if (!answers.has(s.submission)) problems.push(`${where}: submission ${s.submission} isn't in the question's "answers", so it can't be shown.`);
    };
    for (const i of items) (i.item.examples ?? []).forEach((s) => checkSnippet(s, `Example of “${i.item.description}”`));
    const groups = (review.groups ?? []).map((group) => {
        (group.examples ?? []).forEach((s) => checkSnippet(s, `Example of the group “${group.title}”`));
        const g = grade(group.rubric_items, group.adjustment);
        g.unknown.forEach((u) => problems.push(`The group “${group.title}” names the rubric item “${u}”, which the proposed rubric doesn't have.`));
        const members = (group.submissions ?? []).map((m) =>
            typeof m === "number" ? { submission: m, confidence: null } : { submission: m.submission, confidence: typeof m.confidence === "number" ? m.confidence : null }
        );
        members.forEach((m) => checkSnippet(m, `The group “${group.title}”`));
        return { group, grade: g, members };
    });
    const ids = new Set<string>();
    const borderline = (review.borderline ?? []).map((b) => {
        if (ids.has(b.id)) problems.push(`Two borderline answers have the id “${b.id}”.`);
        ids.add(b.id);
        checkSnippet(b, `Borderline answer ${b.id}`);
        return { b, suggestion: b.suggestion ? grade(b.suggestion.rubric_items, b.suggestion.adjustment) : null };
    });
    const titles = new Map<string, string>();
    for (const { group } of groups) {
        const slug = group.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
        if (titles.has(slug)) problems.push(`Two proposed groups are titled alike (“${titles.get(slug)}” and “${group.title}”): give each its own title.`);
        titles.set(slug, group.title);
    }
    const seen = new Map<number, string>();
    for (const { group, members } of groups) {
        for (const { submission: s } of members) {
            if (seen.has(s)) problems.push(`Submission ${s} is in two proposed groups (“${seen.get(s)}” and “${group.title}”).`);
            seen.set(s, group.title);
        }
    }
    const mode = review.mode && GRADING_MODES.includes(review.mode.proposed) ? review.mode.proposed : null;
    if (review.mode && !mode) problems.push(`"mode.proposed" must be one of ${GRADING_MODES.map((m) => `"${m}"`).join(", ")}.`);
    if (mode === "individual" && groups.length) problems.push(`Individual grading is proposed, but so are groups.`);
    return { review, mode, items, active, groups, borderline, fingerprint: fingerprint(JSON.stringify(review)), problems };
}

/** The rubric the reviewer starts from: the proposed items, without those to remove. */
export const proposedRubric = (stage: RubricStageModel): RubricDecision["items"] =>
    stage.active.map((i) => ({ id: i.item.id, description: i.item.description, points: i.item.points, from: i.index }));

/** A proposed item's line in the rubric provided (the PDF's): as it was there, or null if it is new. */
export function originalOf(item: ProposedItem): { id: number | null; description: string; points: number } | null {
    if (item.status === "new") return null;
    const was = item.status === "changed" && item.previous ? item.previous : item;
    return { id: item.id, description: was.description, points: was.points };
}

/**
 * Whether the AI proposes a rubric that differs from the one provided: an item added, removed,
 * reworded, given other points, or moved. Its own word for an item ("changed") doesn't count, only
 * what differs.
 */
export function proposesChange(stage: RubricStageModel): boolean {
    if (!stage.review.provided) return true;
    const original = originalRubric(stage);
    const proposed = stage.items.filter((i) => !i.removed);
    return original.length !== proposed.length || proposed.some((i, k) => !sameText(i.item.description, original[k].description) || i.item.points !== original[k].points);
}

/** The rubric provided (the PDF's), as the reviewer's items: its lines, each tied to the proposed item it became. */
export const originalRubric = (stage: RubricStageModel): RubricDecision["items"] =>
    stage.items.flatMap((i) => {
        const o = originalOf(i.item);
        return o ? [{ ...o, from: i.index }] : [];
    });

/**
 * The reviewer's lines, tied again to the proposal as it is now (`from`, its index): the agent may
 * have revised it since they were chosen. Each keeps its tie while that still points at the same
 * item (same id, or same wording); else it is tied by id, else by wording, else it is the
 * reviewer's own (no tie).
 */
function relink(stage: RubricStageModel, items: RubricDecision["items"]): RubricDecision["items"] {
    const taken = new Set<number>();
    const find = (x: RubricDecision["items"][number]) => {
        const at = (i: ProposedItemModel) => !taken.has(i.index);
        const was = x.from !== undefined ? stage.items[x.from] : undefined;
        const original = was ? originalOf(was.item) : null;
        if (was && at(was) && ((x.id !== null && was.item.id === x.id) || sameText(was.item.description, x.description) || (original && sameText(original.description, x.description)))) return was;
        return (
            (x.id !== null ? stage.items.find((i) => at(i) && i.item.id === x.id) : undefined) ??
            stage.items.find((i) => at(i) && (sameText(i.item.description, x.description) || sameText(originalOf(i.item)?.description ?? "\u0000", x.description)))
        );
    };
    return items.map((x) => {
        const i = find(x);
        if (!i) return { id: x.id, description: x.description, points: x.points };
        taken.add(i.index);
        return { ...x, from: i.index };
    });
}

/**
 * The rubric in use for a question's review: the original (the PDF's) or the proposed one as the
 * reviewer edited it (`working`, shown either way), from their decision — tied to the proposal as
 * it is now. A decision on an earlier proposal that the reviewer hadn't edited follows the new one.
 */
export function rubricInUse(stage: RubricStageModel, decision: RubricDecision | null) {
    const use: "original" | "proposed" = stage.review.provided && decision?.use === "original" ? "original" : "proposed";
    const stale = decision !== null && decision.fingerprint !== stage.fingerprint;
    const mine = decision ? (use === "original" ? decision.proposed_items : decision.items) : undefined;
    const working = !mine || (stale && !decision!.edited) ? proposedRubric(stage) : stale ? relink(stage, mine) : mine;
    const items = use === "original" ? originalRubric(stage) : working;
    return { use, working, items, stale };
}

/** Whether the reviewer's `items` differ from the proposal. */
export const isEdited = (stage: RubricStageModel, items: RubricDecision["items"]) => JSON.stringify(items) !== JSON.stringify(proposedRubric(stage));

/**
 * The rubric file (version 1) for the userscript's Rubric JSON tool: the
 * questions `numbers`, each with the rubric the reviewer settled on.
 */
export function rubricFile(data: AiGrading, decisions: RubricDecision[], numbers: string[]): RubricFile {
    const course = data.assignment?.course_id ?? data.grading?.assignment?.course_id;
    const assignment = data.assignment?.assignment_id ?? data.grading?.assignment?.assignment_id;
    return {
        format: RUBRIC_FORMAT,
        version: RUBRIC_FORMAT_VERSION,
        about: "The rubric settled on in the grading review (review.html), for the canvas-quiz-stats userscript's Rubric JSON tool. Each question's items in order; `points` is the change to the score.",
        ...(course && assignment ? { assignment: { course_id: course, assignment_id: assignment, ...(data.assignment?.title ? { title: data.assignment.title } : {}) } } : {}),
        questions: numbers.flatMap((number) => {
            const q = data.questions.find((x) => x.number === number);
            const d = decisions.find((x) => x.question === number);
            const stage = q ? rubricStage(q) : null;
            const items = d?.items ?? (stage ? proposedRubric(stage) : null);
            if (!q || !items) return [];
            return [{ number, title: q.title ?? "", weight: q.weight, scoring: q.scoring, rubric: items.map((i) => ({ type: "item" as const, points: i.points, description: i.description })) }];
        }),
    };
}
