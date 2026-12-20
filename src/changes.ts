/**
 * What changed: an answer's grading, or a proposed group, as the reviewer saw it (when they
 * approved or reviewed it, or when the page opened) against what it is now, in words.
 */
import type { ProposedGroup } from "./formats";

/** An answer's grading in short, as the reviewer saw it. */
export interface AnswerSnapshot {
    group: string | null;
    items: { description: string; points: number }[];
    adjustment: number | null;
    comment: string | null;
    score: number | null;
    annotations: string[];
}

const short = (s: string, n = 80) => {
    const t = s.replace(/\s+/g, " ").trim();
    return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const q = (s: string) => `“${short(s)}”`;
const pts = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

/** What is in `after` but not `before`, and the other way round (by `key`, counting repeats). */
function added<T>(before: T[], after: T[], key: (x: T) => string): T[] {
    const left = before.map(key);
    return after.filter((x) => {
        const k = left.indexOf(key(x));
        if (k < 0) return true;
        left.splice(k, 1);
        return false;
    });
}

/** How an answer's grading changed, line by line; empty if it didn't. */
export function answerChanges(before: AnswerSnapshot, after: AnswerSnapshot): string[] {
    const out: string[] = [];
    if (before.group !== after.group) {
        out.push(
            before.group === null
                ? `Put in the group ${q(after.group!)}`
                : after.group === null
                  ? `Taken out of the group ${q(before.group)}`
                  : `Moved from the group ${q(before.group)} to ${q(after.group)}`,
        );
    }
    const item = (i: { description: string; points: number }) => `${pts(i.points)} ${q(i.description)}`;
    const key = (i: { description: string; points: number }) => `${i.points}|${i.description}`;
    for (const i of added(after.items, before.items, key)) out.push(`Rubric item no longer applied: ${item(i)}`);
    for (const i of added(before.items, after.items, key)) out.push(`Rubric item now applied: ${item(i)}`);
    if ((before.adjustment ?? 0) !== (after.adjustment ?? 0)) out.push(`Point adjustment: ${pts(before.adjustment ?? 0)} → ${pts(after.adjustment ?? 0)}`);
    if ((before.comment ?? "") !== (after.comment ?? "")) {
        out.push(!before.comment ? `Comment added: ${q(after.comment!)}` : !after.comment ? `Comment removed: ${q(before.comment)}` : `Comment: ${q(before.comment)} → ${q(after.comment)}`);
    }
    for (const a of added(after.annotations, before.annotations, (x) => x)) out.push(`Annotation removed: ${a}`);
    for (const a of added(before.annotations, after.annotations, (x) => x)) out.push(`Annotation added: ${a}`);
    if (before.score !== after.score) out.push(`Score: ${before.score ?? "none"} → ${after.score ?? "none"}`);
    // Same in short, but not the same (an annotation moved, say).
    return out;
}

/** How a proposed group changed, line by line; `item` names a rubric item it refers to. */
export function groupChanges(before: ProposedGroup, after: ProposedGroup, item: (ref: number | string) => string): string[] {
    const out: string[] = [];
    if ((before.description ?? "") !== (after.description ?? "")) {
        out.push(`What its answers have in common: ${q(before.description ?? "")} → ${q(after.description ?? "")}`);
    }
    const refs = (g: ProposedGroup) => (g.rubric_items ?? []).map((r) => item(r));
    for (const r of added(refs(after), refs(before), (x) => x)) out.push(`Rubric item no longer applied: ${r}`);
    for (const r of added(refs(before), refs(after), (x) => x)) out.push(`Rubric item now applied: ${r}`);
    if ((before.adjustment ?? 0) !== (after.adjustment ?? 0)) out.push(`Point adjustment: ${pts(before.adjustment ?? 0)} → ${pts(after.adjustment ?? 0)}`);
    const ids = (g: ProposedGroup) => (g.submissions ?? []).map((s) => (typeof s === "number" ? s : s.submission));
    const joined = added(ids(before), ids(after), String);
    const left = added(ids(after), ids(before), String);
    if (joined.length) out.push(`Answers added: submission${joined.length === 1 ? "" : "s"} ${joined.join(", ")}`);
    if (left.length) out.push(`Answers taken out: submission${left.length === 1 ? "" : "s"} ${left.join(", ")}`);
    const confidence = (g: ProposedGroup) => new Map((g.submissions ?? []).map((s) => (typeof s === "number" ? [s, null] : [s.submission, s.confidence ?? null])));
    const [was, now] = [confidence(before), confidence(after)];
    const surer = [...now].filter(([s, c]) => was.has(s) && was.get(s) !== c).length;
    if (surer) out.push(`The AI's confidence changed for ${surer} of its answers`);
    if (JSON.stringify(before.examples ?? []) !== JSON.stringify(after.examples ?? [])) out.push("Its examples changed");
    return out;
}

/** The lines to show: the changes, or why there are none to show though it changed. */
export function changeLines(lines: string[] | null): string[] {
    if (lines === null) return ["What changed isn't known: it was marked before the page kept what you saw."];
    return lines.length ? lines : ["Only small things changed (where an annotation is, say)."];
}
