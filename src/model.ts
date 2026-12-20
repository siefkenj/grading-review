/**
 * What the page shows of ai-grading.js: each question's rubric, groups and answers, each answer's
 * grade (its own or its group's) with its rubric items and score, its annotations, how doubtful
 * the agent is of it, and the problems found in the file — the ones the "Upload external grading"
 * tool would refuse it for (by the tool's own check), and the review's own.
 */
import { Assignment, pointsToWeight } from "./grading/assignment";
import { checkOfflineText, SCAN_GROUP_TITLE, type Annotation, type ItemRef, type OfflineAnnotation, type OfflineFile, type OfflineGrade, type OfflineQuestion } from "./grading/offline-format";
import type { GsRubricPayload } from "./grading/types";
import { fingerprint, GRADING_MODES, MODE_NAMES, REVIEW_FORMAT, REVIEW_FORMAT_VERSION, type AiGrading, type GradingMode, type ReviewAnswer, type ReviewQuestion, type TranscriptionPiece } from "./formats";
import { rubricStage, type RubricStageModel } from "./rubric-model";
import type { AnswerSnapshot } from "./changes";

/** Below this, the agent's confidence counts as doubtful (the upload tool's default threshold). */
export const DOUBT_THRESHOLD = 0.8;

/**
 * Where the pieces of an answer's transcription are, those that can be drawn: a box of four
 * numbers, left of right and above bottom, near the region, in one of the answer's regions.
 * A piece without a box is left undrawn, as meant (a choice marked on the printed page); `bad`
 * counts those whose box (or text, or region) is wrong.
 * `null` when it gives none (the page then shows the reading beside the scan).
 */
export function placedPieces(review: ReviewAnswer | null | undefined): { pieces: TranscriptionPiece[]; bad: number } | null {
    const given = review?.transcription?.pieces;
    if (!Array.isArray(given) || !given.length) return null;
    const regions = Array.isArray(review!.where) ? review!.where.length : 0;
    const ok = (p: TranscriptionPiece) =>
        p &&
        typeof p.text === "string" &&
        Array.isArray(p.box) &&
        p.box.length === 4 &&
        p.box.every((v) => typeof v === "number" && v >= -0.2 && v <= 1.2) &&
        p.box[0] < p.box[2] &&
        p.box[1] < p.box[3] &&
        (p.region === undefined || (Number.isInteger(p.region) && p.region >= 0 && p.region < regions));
    const pieces = given.filter(ok);
    const unboxed = given.filter((p) => p && typeof p.text === "string" && p.box === undefined).length;
    return { pieces, bad: given.length - pieces.length - unboxed };
}

export interface ItemInfo {
    /** The id the page knows it by: its id in the PDF's rubric, or a negative number for an item not in it. */
    key: number;
    id: number | null;
    /** As the grading site numbers a question's items, from 1. */
    number: number;
    description: string;
    points: number;
    proposed: boolean;
}

export interface ResolvedGrade {
    items: ItemInfo[];
    /** Rubric items the grade names that the question's rubric doesn't have. */
    unknown: string[];
    adjustment: number | null;
    comment: string | null;
    confidence: number | null;
}

export interface AnswerModel {
    key: string;
    question: string;
    submission: number;
    blinded: number | null;
    review: ReviewAnswer | null;
    group: GroupModel | null;
    /** How sure the agent is that the answer belongs in its group. */
    membership: number | null;
    /** The grade it gets: its own, or its group's. */
    grade: ResolvedGrade | null;
    gradeFrom: "own" | "group" | null;
    annotations: Annotation[];
    score: number | null;
    /** Its grading in short (group, grade, annotations): an approval of it holds while this stays the same. */
    fingerprint: string;
    /** Its grading in words, to tell what changed (see changes.ts). */
    snapshot: AnswerSnapshot;
    /** Why it is doubtful, if it is. */
    doubts: string[];
}

export interface GroupModel {
    index: number;
    title: string;
    /** The group for bad scans, to check by hand. */
    scan: boolean;
    grade: ResolvedGrade | null;
    score: number | null;
    reasoning: string | null;
    answers: AnswerModel[];
}

export interface Problem {
    severity: "error" | "warning" | "note";
    question: string | null;
    text: string;
}

export interface QuestionModel {
    number: string;
    /** Whether the grading marks the question. */
    graded: boolean;
    /** The agent's rubric review, if it gave one. */
    rubricStage: RubricStageModel | null;
    review: ReviewQuestion | null;
    title: string;
    weight: number;
    scoring: "positive" | "negative";
    items: ItemInfo[];
    groups: GroupModel[];
    /** Answers in no group. */
    ungrouped: AnswerModel[];
    /** Every answer, in the order shown. */
    answers: AnswerModel[];
    problems: Problem[];
    /** How the marking grades the question: as it says, else as the AI proposed. */
    mode: GradingMode | null;
}

export interface Model {
    data: AiGrading;
    questions: QuestionModel[];
    /** Problems with the whole file. */
    problems: Problem[];
    answer: (key: string) => AnswerModel | undefined;
}

export const answerKey = (question: string, submission: number) => `${question}/${submission}`;
const same = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
const tidy = (n: number) => Math.round(n * 1e6) / 1e6;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The score with `items` applied and `adjustment`, as the grading site works it out (kept between 0 and the weight). */
export function score(q: { weight: number; scoring: "positive" | "negative" }, items: ItemInfo[], adjustment: number | null) {
    const total = (q.scoring === "negative" ? q.weight : 0) + items.reduce((s, i) => s + i.points, 0) + (adjustment ?? 0);
    return tidy(Math.min(q.weight, Math.max(0, total)));
}

/** The structure problems of `data` that stop the page from showing it, if any. */
function fatalProblems(data: unknown): string[] {
    if (!isObject(data)) {
        return ["ai-grading.js must call receiveAiGrading with an object."];
    }
    const out: string[] = [];
    if (data.format !== REVIEW_FORMAT) out.push(`"format" must be "${REVIEW_FORMAT}".`);
    if (data.version !== REVIEW_FORMAT_VERSION) out.push(`"version" must be ${REVIEW_FORMAT_VERSION}.`);
    if (!Array.isArray(data.questions)) out.push(`"questions" must be an array.`);
    if (!isObject(data.grading)) out.push(`"grading" must be an offline-grading file (an object).`);
    if (!isObject(data.pdf) || typeof data.pdf.file !== "string") out.push(`"pdf" must be {"file": "<the blinded PDF's file name>"}.`);
    return out;
}

/**
 * The assignment ai-grading.js describes, as the upload tool's format check reads one: its questions,
 * with every rubric item of theirs (those not in the PDF's rubric under made-up ids), so that the
 * grading is checked against the rubric it is graded with.
 */
function assignmentOf(data: AiGrading): Assignment {
    const payload: GsRubricPayload = {
        assignment: {
            id: data.assignment?.assignment_id ?? data.grading.assignment?.assignment_id ?? 0,
            title: data.assignment?.title ?? "",
            course_id: data.assignment?.course_id ?? data.grading.assignment?.course_id ?? 0,
        },
        has_submissions_and_students: true,
        questions: data.questions.map((q, k) => ({
            id: q.id ?? 1_000_000_000 + k,
            parent_id: null,
            full_index: q.number,
            title: q.title ?? "",
            weight: String(q.weight),
            scoring_type: q.scoring,
            children: null,
        })),
        rubric_items: data.questions.flatMap((q, k) =>
            (q.rubric ?? []).map((i, position) => ({
                    id: typeof i.id === "number" ? i.id : 2_000_000_000 + k * 1000 + position,
                    description: i.description,
                weight: pointsToWeight(i.points, q.scoring),
                position,
                group_id: null,
                question_id: q.id ?? 1_000_000_000 + k,
            }))
        ),
        rubric_item_groups: [],
    };
    return new Assignment(payload);
}

/** Fields the page shows as text (Markdown): made text wherever they are, so that a wrong one can't break the page. */
const TEXT_FIELDS = new Set(["text", "issue", "reasoning", "summary", "description", "rationale", "note", "title", "prompt", "solution", "verbatim", "cleaned", "answered", "comment"]);

/** `data` with its text fields as text: a number becomes its digits, anything else not text an empty string; and the texts every reply, question for the reviewer and borderline case needs, there. */
function withTexts(data: AiGrading): AiGrading {
    const walk = (v: unknown): unknown => {
        if (Array.isArray(v)) return v.map(walk);
        if (!isObject(v)) return v;
        const out: Record<string, unknown> = {};
        for (const [k, x] of Object.entries(v)) {
            out[k] = TEXT_FIELDS.has(k) && x !== undefined && typeof x !== "string" ? (typeof x === "number" ? String(x) : "") : k === "options" && Array.isArray(x) ? x.map((o) => (typeof o === "string" ? o : String(o ?? ""))) : walk(x);
        }
        return out;
    };
    const out = walk(data) as AiGrading;
    out.replies = (Array.isArray(out.replies) ? out.replies : []).filter(isObject).map((r) => ({ ...r, text: r.text ?? "" }));
    for (const q of out.questions) {
        if (Array.isArray(q.questions_for_you)) q.questions_for_you = q.questions_for_you.filter(isObject).map((a) => ({ ...a, id: String(a.id ?? ""), text: a.text ?? "" }));
        if (q.rubric_review && Array.isArray(q.rubric_review.borderline)) q.rubric_review.borderline = q.rubric_review.borderline.filter(isObject).map((b) => ({ ...b, id: String(b.id ?? ""), issue: b.issue ?? "" }));
    }
    return out;
}

/** Read ai-grading.js's data. Throws (with the problems in words) if it can't be shown at all. */
export function buildModel(raw: unknown): Model {
    const fatal = fatalProblems(raw);
    if (fatal.length) {
        throw new Error(fatal.join(" "));
    }
    const data = withTexts(raw as AiGrading);
    const problems: Problem[] = [];
    const byKey = new Map<string, AnswerModel>();
    const offline = new Map<string, OfflineQuestion>();
    for (const q of Array.isArray(data.grading.questions) ? data.grading.questions : []) {
        if (isObject(q) && typeof q.number === "string") {
            offline.set(q.number, q);
        }
    }

    // The upload tool's own check, with the questions and rubric items ai-grading.js gives.
    const questionNumbers = (Array.isArray(data.grading.questions) ? data.grading.questions : []).map((q) => (isObject(q) ? String(q.number) : "?"));
    const upload = checkOfflineText(JSON.stringify(data.grading), assignmentOf(data));
    const questionOfPath = (path: string) => {
        const m = path.match(/^questions\[(\d+)\]/);
        return m ? (questionNumbers[Number(m[1])] ?? null) : null;
    };
    for (const e of upload.errors) {
        const question = questionOfPath(e.path);
        problems.push({ severity: "error", question, text: `grading.${e.path}: ${e.message}` });
    }
    for (const w of upload.warnings) {
        problems.push({ severity: "warning", question: questionOfPath(w.path), text: `grading.${w.path}: ${w.message}` });
    }
    const questions: QuestionModel[] = data.questions.map((rq) => {
        const qProblems: Problem[] = [];
        const problem = (severity: Problem["severity"], text: string) => qProblems.push({ severity, question: rq.number, text });
        const items: ItemInfo[] = (rq.rubric ?? []).map((i, k) => ({
            key: i.id ?? -(k + 1),
            id: i.id,
            number: k + 1,
            description: i.description,
            points: i.points,
            proposed: i.id === null,
        }));
        const findItem = (ref: ItemRef): ItemInfo | null => (typeof ref === "number" ? items.find((i) => i.id === ref) : items.find((i) => same(i.description, ref))) ?? null;
        const resolve = (g: OfflineGrade | undefined): ResolvedGrade | null => {
            if (!isObject(g)) {
                return null;
            }
            const refs = Array.isArray(g.rubric_items) ? g.rubric_items : [];
            const found = refs.map((r) => findItem(r));
            return {
                items: found.filter((i): i is ItemInfo => i !== null).sort((a, b) => a.number - b.number),
                unknown: refs.filter((_, k) => !found[k]).map(String),
                adjustment: typeof g.adjustment === "number" ? g.adjustment : null,
                comment: typeof g.comment === "string" && g.comment.trim() ? g.comment : null,
                confidence: typeof g.confidence === "number" ? g.confidence : null,
            };
        };
        const scoreOf = (g: ResolvedGrade | null) => (g && g.items.length ? score(rq, g.items, g.adjustment) : null);
        const annotation = (n: OfflineAnnotation): Annotation | null => {
            if (!isObject(n)) {
                return null;
            }
            const item = n.rubric_item !== undefined ? findItem(n.rubric_item) : null;
            const at = Array.isArray(n.at) && n.at.length === 2 ? (n.at as [number, number]) : null;
            const box = Array.isArray(n.box) && n.box.length === 4 ? (n.box as [number, number, number, number]) : null;
            if (!at && !box) {
                return null;
            }
            return { kind: n.kind, item: item?.key ?? null, text: typeof n.text === "string" && n.text.trim() ? n.text : null, at, box, region: Number.isInteger(n.region) ? n.region! : 0 };
        };

        const oq = offline.get(rq.number);
        const graded = !!oq;
        const rubricReview = rubricStage(rq);
        rubricReview?.problems.forEach((p) => problem("warning", p));
        if (!graded && !rubricReview) {
            problem("note", `Neither a rubric review nor marking for question ${rq.number} yet.`);
        }
        const reviewOf = new Map((rq.answers ?? []).map((a) => [a.submission, a]));
        const ownOf = new Map((Array.isArray(oq?.answers) ? oq!.answers : []).filter(isObject).map((a) => [a.submission, a]));
        const groups: GroupModel[] = (Array.isArray(oq?.groups) ? oq!.groups : []).filter(isObject).map((g, index) => {
            const grade = resolve(g.grade);
            return {
                index,
                title: String(g.title ?? ""),
                scan: same(String(g.title ?? ""), SCAN_GROUP_TITLE),
                grade,
                score: scoreOf(grade),
                reasoning: (rq.groups ?? []).find((n) => same(n.title, String(g.title ?? "")))?.reasoning ?? null,
                answers: [],
            };
        });
        const groupOf = new Map<number, { group: GroupModel; confidence: number | null }>();
        (Array.isArray(oq?.groups) ? oq!.groups : []).filter(isObject).forEach((g, k) => {
            for (const m of Array.isArray(g.answers) ? g.answers : []) {
                if (isObject(m) && typeof m.submission === "number" && !groupOf.has(m.submission)) {
                    groupOf.set(m.submission, { group: groups[k], confidence: typeof m.confidence === "number" ? m.confidence : null });
                }
            }
        });

        const submissions = [...new Set([...reviewOf.keys(), ...groupOf.keys(), ...ownOf.keys()])];
        const answers: AnswerModel[] = submissions.map((submission) => {
            const review = reviewOf.get(submission) ?? null;
            const own = ownOf.get(submission);
            const membership = groupOf.get(submission) ?? null;
            const ownGrade = resolve(own?.grade);
            const grade = ownGrade ?? membership?.group.grade ?? null;
            const annotations = (Array.isArray(own?.annotations) ? own!.annotations : []).map(annotation).filter((a): a is Annotation => a !== null);
            const doubts: string[] = [];
            const doubt = (what: string, c: number | null | undefined) => {
                if (typeof c === "number" && c < DOUBT_THRESHOLD) doubts.push(`${what} ${c}`);
            };
            doubt("in its group:", membership?.confidence);
            doubt("grade:", grade?.confidence);
            doubt("transcription:", review?.transcription?.confidence);
            if (membership?.group.scan) doubts.push("possible bad scan");
            if (!review) {
                problem("warning", `Submission ${submission} is graded but not in the question's "answers": its scan can't be shown.`);
            } else if (!Array.isArray(review.where) || !review.where.length) {
                problem("warning", `Submission ${submission} has no "where": its scan can't be shown.`);
            }
            if (review && graded && !review.transcription?.verbatim?.trim()) {
                problem("note", `Submission ${submission} has no transcription.`);
            }
            const placed = placedPieces(review);
            if (placed?.bad) {
                problem("warning", `Submission ${submission}: ${placed.bad} of its transcription's "pieces" can't be drawn (each needs "text"; "box", if given, [left, top, right, bottom] as fractions of the region; "region" one of its regions).`);
            }
            const model: AnswerModel = {
                key: answerKey(rq.number, submission),
                question: rq.number,
                submission,
                blinded: review?.blinded ?? null,
                review,
                group: membership?.group ?? null,
                membership: membership?.confidence ?? null,
                grade,
                gradeFrom: ownGrade ? "own" : membership?.group.grade ? "group" : null,
                annotations,
                score: scoreOf(grade),
                fingerprint: fingerprint(
                    JSON.stringify([
                        membership?.group.title ?? null,
                        grade ? [grade.items.map((i) => [i.id, i.description, i.points]), grade.unknown, grade.adjustment, grade.comment] : null,
                        annotations.map((n) => ({ ...n, item: n.item === null ? null : (items.find((i) => i.key === n.item)?.description ?? n.item) })),
                    ])
                ),
                doubts,
                snapshot: {
                    group: membership?.group.title ?? null,
                    items: (grade?.items ?? []).map((i) => ({ description: i.description, points: i.points })),
                    adjustment: grade?.adjustment ?? null,
                    comment: grade?.comment ?? null,
                    score: scoreOf(grade),
                    annotations: annotations.map((n) => {
                        const linked = n.item === null ? null : (items.find((i) => i.key === n.item)?.description ?? null);
                        return `${n.kind}${n.box ? " (boxed)" : ""}${linked ? ` on “${linked.replace(/\s+/g, " ").trim().slice(0, 60)}”` : ""}${n.text ? `: “${n.text.replace(/\s+/g, " ").trim().slice(0, 80)}”` : ""}`;
                    }),
                },
            };
            byKey.set(model.key, model);
            return model;
        });
        const order = (a: AnswerModel, b: AnswerModel) => (a.blinded ?? Infinity) - (b.blinded ?? Infinity) || a.submission - b.submission;
        answers.sort(order);
        for (const a of answers) {
            a.group?.answers.push(a);
        }
        const ungrouped = answers.filter((a) => !a.group);

        // The marking follows its grading mode; and a group's answers are always graded together.
        const mode: GradingMode | null = rq.mode && GRADING_MODES.includes(rq.mode) ? rq.mode : (rubricReview?.mode ?? null);
        if (rq.mode && !GRADING_MODES.includes(rq.mode)) problem("error", `"mode" must be one of ${GRADING_MODES.map((m) => `"${m}"`).join(", ")}.`);
        if (graded) {
            const name = (a: AnswerModel) => `Submission ${a.blinded ?? a.submission}`;
            for (const a of answers) {
                if (a.group && !a.group.scan && a.gradeFrom === "own") {
                    problem("error", `${name(a)} has a grade of its own in the group “${a.group.title}”: a group's answers are all graded together (give it a group of its own).`);
                }
            }
            if (mode === "groups" || mode === "groups+comments") {
                const alone = answers.filter((a) => !a.group && a.grade);
                if (alone.length) problem("error", `${MODE_NAMES[mode]}: every answer is in a group, but ${alone.map(name).join(", ")} ${alone.length === 1 ? "is" : "are"} graded by ${alone.length === 1 ? "itself" : "themselves"} (a group of one, if need be).`);
            }
            if (mode === "groups") {
                const commented = answers.filter((a) => a.group && !a.group.scan && a.annotations.length);
                if (commented.length) problem("error", `Groups only: no answer has comments of its own, but ${commented.map(name).join(", ")} ${commented.length === 1 ? "has" : "have"} (or grade the question with groups + tailored comments).`);
            }
            if (mode === "individual" && groups.some((g) => !g.scan)) {
                problem("error", `Individual grading: no groups, but the grading has ${plural(groups.filter((g) => !g.scan).length, "group")}.`);
            }
        }
        return {
            number: rq.number,
            graded,
            rubricStage: rubricReview,
            review: rq,
            title: rq.title ?? "",
            weight: rq.weight,
            scoring: rq.scoring,
            items,
            groups,
            ungrouped,
            answers: [...groups.flatMap((g) => g.answers), ...ungrouped],
            problems: qProblems,
            mode,
        };
    });
    for (const n of offline.keys()) {
        if (!data.questions.some((q) => q.number === n)) {
            problems.push({ severity: "error", question: null, text: `The grading grades question ${n}, which "questions" doesn't describe.` });
        }
    }
    // The upload check's problems with a question go with it.
    for (const q of questions) {
        q.problems = [...problems.filter((p) => p.question === q.number), ...q.problems];
    }
    // The agent's replies may name answers as {{<submission id>}}: shown as their numbers (**#7**).
    const blinded = new Map<number, number>();
    for (const q of data.questions) for (const a of q.answers ?? []) if (a.blinded !== undefined) blinded.set(a.submission, a.blinded);
    if (Array.isArray(data.replies)) {
        data.replies = data.replies.map((r) => (typeof r.text === "string" ? { ...r, text: r.text.replace(/\{\{\s*(\d+)\s*\}\}/g, (_, id) => `**#${blinded.get(Number(id)) ?? id}**`) } : r));
    }
        return { data, questions, problems: problems.filter((p) => p.question === null || !questions.some((q) => q.number === p.question)), answer: (k) => byKey.get(k) };
}

/** Every problem of the model, in words, for the feedback file. */
export const allProblems = (m: Model) => [...m.problems, ...m.questions.flatMap((q) => q.problems)].map((p) => `${p.severity}${p.question ? ` (question ${p.question})` : ""}: ${p.text}`);

/** The grading for the upload tool: all of it, or only the approved answers. */
export function exportGrading(model: Model, keep: ((question: string, submission: number) => boolean) | null): OfflineFile {
    const grading: OfflineFile = JSON.parse(JSON.stringify(model.data.grading));
    if (!keep) return grading;
    grading.questions = (Array.isArray(grading.questions) ? grading.questions : [])
        .map((q) => ({
            ...q,
            // (As malformed as the file may be: the upload check says what is wrong with it.)
            ...(Array.isArray(q.groups) ? { groups: q.groups.map((g) => ({ ...g, answers: (Array.isArray(g?.answers) ? g.answers : []).filter((m) => keep(q.number, m?.submission)) })).filter((g) => g.answers.length) } : {}),
            ...(Array.isArray(q.answers) ? { answers: q.answers.filter((a) => keep(q.number, a?.submission)) } : {}),
        }))
        .filter((q) => (q.groups?.length ?? 0) + (q.answers?.length ?? 0) > 0);
    return grading;
}
