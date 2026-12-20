/**
 * The two files of a review, and the names they go by:
 *
 * A question may have a rubric review (`rubric_review`: the agent's proposed rubric, or its
 * assessment of the one it was given, with examples, borderline answers and proposed groups), marking
 * (its part of `grading`), or both: the page shows whatever the agent gives.
 *
 * - `ai-grading.js`, written by the grading agent: its grading (an offline-grading file, as the
 *   canvas-quiz-stats userscript's "Upload external grading" tool reads it) with what a reviewer
 *   needs beside it — where each answer is in the blinded PDF, its transcription, the agent's
 *   reasons, and its replies to the reviewer's feedback. A script (a call of
 *   `window.receiveAiGrading`), not JSON, so that a page opened from disk can read it.
 * - `grading-feedback.json`, written by the review page: what the reviewer approved, and their
 *   feedback for the agent.
 */
import type { AnswerSnapshot } from "./changes";
import type { ItemRef, OfflineFile } from "./grading/offline-format";
import type { RegionRect } from "./grading/region-view";

export const REVIEW_FORMAT = "ai-grading-review";
export const REVIEW_FORMAT_VERSION = 1;
export const FEEDBACK_FORMAT = "grading-feedback";
export const FEEDBACK_FORMAT_VERSION = 1;

export const GRADING_SCRIPT = "ai-grading.js";
export const GRADING_CALLBACK = "receiveAiGrading";
export const FEEDBACK_FILE = "grading-feedback.json";

// ------------------------------------------------------------------------------ ai-grading.js

export interface ReviewRubricItem {
    /** Its id in the PDF's rubric (*-rubric.json / *-grading.json, attached to it); null for an item not in it. */
    id: number | null;
    description: string;
    /** The change to the score (negative takes points off), as in *-grading.json. */
    points: number;
}

export interface Transcription {
    /** The answer as written, line for line, math typeset as LaTeX in $$…$$ and $$$…$$$. */
    verbatim: string;
    /** The same, with only spacing and line breaks tidied. */
    cleaned?: string;
    /** How sure the agent is of its reading, from 0 to 1. */
    confidence?: number;
    /** Where each piece of `verbatim` (each line, each tab-separated part of one) is on the scan, roughly. */
    pieces?: TranscriptionPiece[];
}

export interface TranscriptionPiece {
    /** The piece, as in `verbatim`. */
    text: string;
    /** Around its ink: `[left, top, right, bottom]`, fractions of the answer's region (as annotations). */
    box: [number, number, number, number];
    /** Which of the answer's regions (0 if left out). */
    region?: number;
}

export interface ReviewAnswer {
    submission: number;
    /** "Submission N" in the blinded PDF's bookmarks. */
    blinded?: number;
    /** Where the answer is in the PDF: page `pdf_page` (from 1), the rectangle in percent of the page. */
    where: (RegionRect & { pdf_page: number })[];
    transcription?: Transcription;
    /** Why the agent graded it so (not uploaded). */
    reasoning?: string;
}

export interface ReviewQuestion {
    number: string;
    /** The question's id on the grading site. */
    id?: number;
    title?: string;
    weight: number;
    scoring: "positive" | "negative";
    /** The question as printed, typeset. */
    prompt?: string;
    /** A worked solution. */
    solution?: string;
    rubric: ReviewRubricItem[];
    answers: ReviewAnswer[];
    /** Why each group was made and graded so. */
    groups?: { title: string; reasoning?: string }[];
    /** How the marking grades the question (the mode the reviewer approved, else the one proposed). */
    mode?: GradingMode;
    /** The agent's questions for the reviewer about this question. */
    questions_for_you?: Ask[];
    /** The rubric the agent proposes, or its assessment of the rubric there is. */
    rubric_review?: RubricReview;
}

/**
 * A question the agent asks the reviewer:
 * - "general": something that affects a lot of the grading (how lenient a rubric item should be,
 *   say), with `options` to choose from if it has them;
 * - "check": "Check my conclusion" — a spot check: did the agent grade this answer (`submission`;
 *   `box` the part to look at) the way the reviewer wants? `grade` is what it gave.
 */
export interface Ask {
    /** Unique in the question ("a1", "a2", …), so the reviewer's answer can name it. */
    id: string;
    kind: "general" | "check";
    /** The question, in Markdown with math. */
    text: string;
    options?: string[];
    submission?: number;
    region?: number;
    box?: [number, number, number, number];
    grade?: { rubric_items: ItemRef[]; adjustment?: number };
    reasoning?: string;
    /** The reviewer's answer, as the agent recorded it once it acted on it: the question is settled (it stays, answered, whatever the page remembers). */
    answered?: string;
    /** Answers the question refers to, shown with it: each a submission id, or one with a `box` (the part to look at) and a `note`. Answers named in the text as `{{<submission id>}}` are shown too. */
    refers_to?: (number | Snippet)[];
}

/** The two parts of a question's review, as the page shows them: its rubric, and its marking. */
export type Stage = "rubric" | "marking";

/** Part of an answer: a box in its region (fractions of the region, as annotations), or all of it. */
export interface Snippet {
    submission: number;
    /** Which of the answer's regions (from 0). */
    region?: number;
    /** [left, top, right, bottom], as fractions of the region; the whole region if left out. */
    box?: [number, number, number, number];
    note?: string;
}

export interface ProposedItem {
    /** Its id in the PDF's rubric, for an item from it; null for a new one. */
    id: number | null;
    description: string;
    points: number;
    /** Against the rubric provided: kept as it is, changed, new, or to be removed. */
    status?: "kept" | "changed" | "new" | "removed";
    /** What a changed item was. */
    previous?: { description: string; points: number };
    /** Why the item is there (or changed, or removed). */
    rationale?: string;
    /** Answers that show when the item applies. */
    examples?: Snippet[];
}

export interface Borderline {
    /** Unique in the question, so feedback can name it ("b1", "b2", …). */
    id: string;
    submission: number;
    region?: number;
    box?: [number, number, number, number];
    /** What is unclear about it under the rubric. */
    issue: string;
    /** The grade the agent would give it. */
    suggestion?: { rubric_items: ItemRef[]; adjustment?: number };
    reasoning?: string;
    /** Other answers like it, which the decision settles too. */
    similar?: number[];
}

export interface ProposedGroup {
    title: string;
    /** The titles it had in earlier revisions (renamed, or others merged into it): comments made on them stay with it. */
    previous_titles?: string[];
    /** What its answers have in common. */
    description?: string;
    /** The grade its answers would get, by the proposed rubric. */
    rubric_items: ItemRef[];
    adjustment?: number;
    /** The answers in it: each its submission id, with the AI's confidence that it belongs (0 to 1), or the bare id. */
    submissions: (number | { submission: number; confidence?: number })[];
    examples?: Snippet[];
}

/**
 * How a question is graded:
 * - "groups": every answer is in a group; each group has one grade and one comment, and no answer
 *   has comments of its own.
 * - "groups+comments": every answer is in a group with one grade, and each may have comments of its
 *   own (annotations) tailored to it.
 * - "individual": no groups; each answer is graded by itself.
 * Never groups with grades of their own for some answers: a group's answers are all graded together.
 * (The group for possibly bad scans, never graded, may be there whichever it is.)
 */
export type GradingMode = "groups" | "groups+comments" | "individual";
export const GRADING_MODES: GradingMode[] = ["groups", "groups+comments", "individual"];
export const MODE_NAMES: Record<GradingMode, string> = { groups: "Groups only", "groups+comments": "Groups + tailored comments", individual: "Individual grading" };

export interface RubricReview {
    /** True if this assesses a rubric the agent was given (the PDF's, or one from the person); false if the rubric is the agent's own proposal. */
    provided: boolean;
    /** The answers, in short, and the approach. */
    summary?: string;
    /** The whole rubric proposed, in order (with the items to remove, marked so). */
    items: ProposedItem[];
    /** Answers the rubric doesn't settle, for the reviewer to decide. */
    borderline?: Borderline[];
    /** How the AI proposes to grade the question (see `GradingMode`), and why. */
    mode?: { proposed: GradingMode; reasoning?: string };
    groups?: ProposedGroup[];
}

export type ReplyStatus = "done" | "declined" | "question";

export interface Reply {
    /** The feedback's id. */
    feedback: string;
    /** How many of the reviewer's messages on it this answers (1 + its follow-ups). */
    seen: number;
    status: ReplyStatus;
    text: string;
    /** The revision that made the change. */
    revision?: number;
}

export interface AiGrading {
    format: typeof REVIEW_FORMAT;
    version: typeof REVIEW_FORMAT_VERSION;
    /** Goes up by one each time the agent writes the file. */
    revision: number;
    updated?: string;
    grader?: string;
    /** What this revision changed. */
    summary?: string;
    /** The blinded PDF: its file name, its pages, and (`data`, base64) the PDF itself, so the page needs no other file. */
    pdf: { file: string; pages?: number; data?: string };
    assignment?: { course_id?: number; assignment_id?: number; title?: string };
    questions: ReviewQuestion[];
    grading: OfflineFile;
    replies?: Reply[];
}

// ---------------------------------------------------------------------- grading-feedback.json

export interface Approval {
    question: string;
    submission: number;
    /** The revision approved. */
    revision: number;
    /** The grading approved (its group, grade and annotations), to tell when it changes. */
    fingerprint: string;
    /** The same, in words: for the page to say what changed since (not for the agent). */
    seen?: AnswerSnapshot;
}

export type FeedbackTarget = "general" | "question" | "group" | "answer" | "annotation" | "transcription" | "rubric" | "rubric-item" | "borderline" | "proposed-group" | "ask" | "spot-check";

export interface Feedback {
    id: string;
    created: string;
    /** The revision the reviewer was looking at. */
    revision: number;
    status: "open" | "resolved";
    on: FeedbackTarget;
    question?: string;
    submission?: number;
    group?: string;
    /** Which of the answer's annotations (from 0, in the order of the grading's `answers[].annotations`). */
    annotation?: number;
    /** On the rubric review: the proposed rubric item (its index in `rubric_review.items`, and its description then). */
    item?: { index: number; description: string };
    /** On the rubric review: the borderline answer (its `id`). */
    borderline?: string;
    /** Several answers the comment is about (chosen together, as in a proposed group's details). */
    submissions?: number[];
    /** A spot check: the score whose answers the reviewer looked at a sample of. */
    points?: number;
    /** An answer to one of the agent's questions (`questions_for_you`): its `id`, and the reviewer's `choice` — one of its options, or "yes" / "no" for a check. */
    ask?: string;
    choice?: string;
    text: string;
    /** A place on the answer: which region, and where as fractions of it. */
    pin?: { region: number; at: [number, number] };
    /** The grade the reviewer wants instead. */
    proposed_grade?: { rubric_items: ItemRef[]; adjustment?: number };
    /** The group the answer belongs in instead. */
    proposed_group?: string;
    followups: { created: string; text: string }[];
}

/** The rubric the reviewer settled on for a question. */
export interface RubricDecision {
    question: string;
    /** "approved": the agent may grade with `items`; "draft": the reviewer has edited it, but not approved it yet. */
    status: "draft" | "approved";
    /** The revision of ai-grading.js it was decided on. */
    revision: number;
    /** The agent's proposal it was decided on, to tell when it changes. */
    fingerprint: string;
    /** The rubric, in order: each item as the reviewer left it, with `from`, the index of the proposed item it came from (none if the reviewer added it). */
    items: { id: number | null; description: string; points: number; from?: number }[];
    /** Whether the reviewer changed the proposal (wording, points, items added, removed or moved). */
    edited: boolean;
    /** How the question is to be graded, as the reviewer chose (the AI's proposal if left out). */
    mode?: GradingMode;
    /** Which rubric the reviewer chose: the one provided (the PDF's) or the proposed one (with their edits). `items` is it, either way. */
    use?: "original" | "proposed";
    /** The page's own: with `use: "original"`, the reviewer's edits to the proposed rubric, kept for if they switch back. */
    proposed_items?: { id: number | null; description: string; points: number; from?: number }[];
}

export interface FeedbackFile {
    format: typeof FEEDBACK_FORMAT;
    version: typeof FEEDBACK_FORMAT_VERSION;
    about: string;
    assignment?: AiGrading["assignment"];
    pdf?: string;
    reviewer?: string;
    saved: string;
    /** The newest revision of ai-grading.js the reviewer has seen. */
    seen_revision: number;
    approvals: Approval[];
    /** What the reviewer has marked as reviewed (a proposed group: "<question>/group/<title>"), with the fingerprint of what they saw. */
    reviewed: { key: string; fingerprint: string; seen?: ProposedGroup }[];
    /** Each question's rubric as the reviewer approved (or is editing) it. */
    rubrics: RubricDecision[];
    feedback: Feedback[];
    /** Problems the page found in ai-grading.js, for the agent to fix. */
    problems: string[];
    /** The PDF the page has kept (its name and size): while it is the one in ai-grading.js, that may leave out `pdf.data`. */
    pdf_kept?: { file: string; bytes: number };
}

export const FEEDBACK_ABOUT =
    "Written by the grading review page (review.html) for the agent that wrote ai-grading.js. `approvals`: the answers the reviewer approved, at a revision; an approval whose `fingerprint` no longer matches the answer's grading is shown as changed since. `feedback`: the reviewer's comments, each on the whole grading (`on: \"general\"`), a question, a group (by `group` title), an answer (by `submission`), one of its annotations (`annotation`, its index), or its transcription; with `pin` (a place on the answer: `region`, and `at` as fractions of it), `proposed_grade` and `proposed_group` when the reviewer gave them, and `followups`. Each needs a reply (in ai-grading.js's `replies`) while it is `open` and its replies have `seen` fewer than 1 + its number of follow-ups. `rubrics`: each question's rubric as the reviewer approved it (`status: \"approved\"`: mark with exactly these `items`) or is still editing it (`\"draft\"`); `from` ties an item to the proposed item it came from; `use` says whether the reviewer chose the original rubric or the proposed one (ignore `proposed_items`). Rubric feedback is on a question's proposed rubric as a whole (`on: \"rubric\"`), a proposed item (`item`: its index and description), a borderline answer (`borderline`: its id; `proposed_grade` is the reviewer's decision), or a proposed group (`group`; with `submissions`, about those of its answers). Answers to the agent's questions (`questions_for_you`) are feedback with `on: \"ask\"`: `ask` (the question's id), `choice` (an option, or \"yes\" / \"no\" for a check), `text`, and for a check answered no, `proposed_grade`. `reviewed`: what the reviewer has marked as looked over (a proposed group: `<question>/group/<title>`), to tell when it changes. Spot checks are feedback with `on: \"spot-check\"` and `points` (the score of the answers the reviewer looked at a sample of), with `submissions` if about some of them. `seen`, in approvals and `reviewed`: what the reviewer saw, for the page to say what changed since (ignore it). `problems`: what the page found wrong in ai-grading.js. `pdf_kept`: the PDF the page has kept (its `file` name and size in `bytes`): while it is the PDF of ai-grading.js, leave `pdf.data` out.";

export function emptyFeedback(): FeedbackFile {
    return {
        format: FEEDBACK_FORMAT,
        version: FEEDBACK_FORMAT_VERSION,
        about: FEEDBACK_ABOUT,
        saved: new Date(0).toISOString(),
        seen_revision: 0,
        approvals: [],
        reviewed: [],
        rubrics: [],
        feedback: [],
        problems: [],
    };
}

/** A short hash of `text` (53 bits, as hex): fingerprints of what the reviewer approved, to tell when it changes. */
export function fingerprint(text: string): string {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < text.length; i++) {
        const c = text.charCodeAt(i);
        h1 = Math.imul(h1 ^ c, 2654435761);
        h2 = Math.imul(h2 ^ c, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

/** How many messages the reviewer has written on feedback `f`. */
export const messageCount = (f: Feedback) => 1 + f.followups.length;

/** Feedback `f`'s replies, oldest first. */
export const repliesTo = (f: Feedback, replies: Reply[] | undefined) => (replies ?? []).filter((r) => r.feedback === f.id);

/** Whether feedback `f` is waiting for the agent: open, with a message it hasn't replied to. */
export function awaitingReply(f: Feedback, replies: Reply[] | undefined) {
    if (f.status !== "open") {
        return false;
    }
    const seen = Math.max(0, ...repliesTo(f, replies).map((r) => Number(r.seen) || 0));
    return seen < messageCount(f);
}

/** Read a feedback file (as the page saved it), or throw. */
export function parseFeedback(text: string): FeedbackFile {
    const data = JSON.parse(text.replace(/^﻿/, ""));
    if (!data || typeof data !== "object" || data.format !== FEEDBACK_FORMAT) {
        throw new Error(`Not a ${FEEDBACK_FILE} (its "format" isn't "${FEEDBACK_FORMAT}").`);
    }
    const out = { ...emptyFeedback(), ...data } as FeedbackFile;
    out.approvals = Array.isArray(out.approvals) ? out.approvals : [];
    out.rubrics = Array.isArray(out.rubrics) ? out.rubrics : [];
    out.reviewed = Array.isArray(out.reviewed) ? out.reviewed : [];
    out.feedback = (Array.isArray(out.feedback) ? out.feedback : []).map((f) => ({ ...f, followups: Array.isArray(f.followups) ? f.followups : [] }));
    return out;
}
