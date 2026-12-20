/**
 * Spot check: the answers by the score they get — the proposed groups' (by the rubric in use) in
 * the rubric review, the marking's in the marking — a tile per score; a click shows a random sample
 * of that score's answers, to check, and comment on (some of them, or the score as a whole).
 */
import React from "react";
import { AnswerCards, SelectRow, useAnswerView } from "./AnswerGrid";
import { Composer, Dialog, GroupName, plural, RubricSelection, Thread } from "./components";
import { Context } from "./context";
import type { Stage } from "./formats";
import { DOUBT_THRESHOLD, type QuestionModel } from "./model";
import { useRubricInUse } from "./RubricStage";

/** An answer as a spot check shows it: its score, and where it comes from (its group). */
interface Scored {
    submission: number;
    score: number;
    /** Its group\'s name; null: graded on its own. */
    from: string | null;
    confidence: number | null;
    /** The rubric items it gets (their keys). */
    items: (string | number)[];
}

const SAMPLE = 6;
export const spotSection = (points: number) => `spot-${points}`;

/** The answers with a score: the marking's (in the marking), else the proposed groups' by the rubric in use. */
function useScored(q: QuestionModel, view: Stage): Scored[] {
    const rubric = useRubricInUse(q);
    if (view === "marking") {
        return q.answers
            .filter((a) => a.score !== null)
            .map((a) => ({ submission: a.submission, score: a.score!, from: a.group?.title ?? null, confidence: a.membership, items: (a.grade?.items ?? []).map((i) => i.key) }));
    }
    return (q.rubricStage?.groups ?? []).flatMap(({ group, members }) => {
        const s = rubric.select(group.rubric_items ?? [], group.adjustment);
        return members.map((m) => ({ submission: m.submission, score: s.score, from: group.title, confidence: m.confidence, items: [...s.selected] }));
    });
}

export function SpotCheckPanel({ q, view }: { q: QuestionModel; view: Stage }) {
    const ctx = React.useContext(Context);
    const scored = useScored(q, view);
    if (!scored.length) return null;
    const scores = [...new Set(scored.map((s) => s.score))].sort((a, b) => b - a);
    return (
        <section className="framed spot-panel" aria-label="Spot check">
            <span className="framed-label">Spot check</span>
            <div className="spot-tiles">
                {scores.map((points) => {
                    const n = scored.filter((s) => s.score === points).length;
                    return (
                        <a
                            key={points}
                            className="spot-tile"
                            href={`#/q/${encodeURIComponent(q.number)}/${view}/${spotSection(points)}`}
                            onClick={(e) => {
                                e.preventDefault();
                                ctx.goToSection(q.number, spotSection(points));
                            }}
                            title={`Check a sample of the ${plural(n, "answer")} that get ${points} / ${q.weight}`}
                        >
                            <span className="spot-score">
                                <strong>{points}</strong> / {q.weight}
                            </span>
                            <span className="muted">{plural(n, "answer")}</span>
                        </a>
                    );
                })}
            </div>
        </section>
    );
}

function shuffled<T>(list: T[]): T[] {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

export function SpotCheckDialog({ q, view, points, onGo, onClose }: { q: QuestionModel; view: Stage; points: number; onGo: (section: string) => void; onClose: () => void }) {
    const ctx = React.useContext(Context);
    const every = useScored(q, view);
    const scored = every.filter((s) => s.score === points);
    // The scores, as the spot check's tiles show them (highest first): ‹ › and ← → go from one to the next.
    const scores = [...new Set(every.map((s) => s.score))].sort((a, b) => b - a);
    const k = scores.indexOf(points);
    const goTo = (j: number) => j >= 0 && j < scores.length && j !== k && onGo(spotSection(scores[j]));
    const [order, setOrder] = React.useState(() => shuffled(scored.map((s) => s.submission)));
    const [all, setAll] = React.useState(false);
    const [selected, setSelected] = React.useState<Set<number>>(new Set());
    const [composing, setComposing] = React.useState(false);
    // Another score: a sample of its answers, none ticked, no comment being written. A new revision:
    // answers that now get this score join the order the sample is drawn from, those that no longer do leave it (and their ticks).
    const ids = scored.map((s) => s.submission);
    const idsKey = [...ids].sort((a, b) => a - b).join(",");
    const lastPoints = React.useRef(points);
    React.useEffect(() => {
        if (lastPoints.current !== points) {
            lastPoints.current = points;
            setOrder(shuffled(ids));
            setAll(false);
            setSelected(new Set());
            setComposing(false);
            return;
        }
        const now = new Set(ids);
        setOrder((o) => {
            const kept = o.filter((s) => now.has(s));
            const added = shuffled(ids.filter((s) => !kept.includes(s)));
            return kept.length === o.length && !added.length ? o : [...kept, ...added];
        });
        setSelected((sel) => {
            const next = new Set([...sel].filter((s) => now.has(s)));
            return next.size === sel.size ? sel : next;
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [points, idsKey]);
    React.useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName) || (e.target as HTMLElement).isContentEditable) return;
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key === "ArrowRight") goTo(k + 1);
            else if (e.key === "ArrowLeft") goTo(k - 1);
            else return;
            e.preventDefault();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    });
    const { zoom, reading, settings } = useAnswerView();
    const { lines } = useRubricInUse(q);
    const blinded = (s: number) => q.review?.answers.find((a) => a.submission === s)?.blinded ?? s;
    const shown = (all ? order : order.slice(0, SAMPLE)).map((s) => scored.find((x) => x.submission === s)).filter((x): x is Scored => !!x);
    // The rubric, with how many of the answers shown get each item.
    const counts = new Map<string | number, number>();
    for (const s of shown) for (const i of s.items) counts.set(i, (counts.get(i) ?? 0) + 1);
    const rubricLines = view === "marking" ? q.items : lines;
    const thread = ctx.feedback.feedback.filter((f) => f.on === "spot-check" && f.question === q.number && f.points === points);
    return (
        <Dialog
            title={
                <>
                    Spot check: {points} / {q.weight} pts
                </>
            }
            actions={
                <div className="group-nav">
                    <button onClick={() => goTo(k - 1)} disabled={k <= 0} title={k > 0 ? `${scores[k - 1]} / ${q.weight} (←)` : undefined}>
                        ‹ Previous score
                    </button>
                    <span className="muted">
                        {k + 1} of {scores.length}
                    </span>
                    <button onClick={() => goTo(k + 1)} disabled={k < 0 || k >= scores.length - 1} title={k < scores.length - 1 ? `${scores[k + 1]} / ${q.weight} (→)` : undefined}>
                        Next score ›
                    </button>
                </div>
            }
            onClose={onClose}
            wide
            tall
        >
            <div className="group-body">
                <div className="group-details-top">
                    {/* Top left: which answers these are, and another sample of them, or all. */}
                    <div className="group-details-main">
                        <div className="group-details-bar">
                            <span className="muted">
                                {all || scored.length <= SAMPLE ? `All ${plural(scored.length, "answer")}` : `A sample of ${SAMPLE} of the ${scored.length} answers`} that get {points} / {q.weight}
                                {view === "rubric" ? ", by the proposed groups" : ""}
                            </span>
                            {!all && scored.length > SAMPLE && (
                                <div className="group-details-counts">
                                    <button
                                        className="small"
                                        onClick={() => {
                                            // Ticks on answers no longer shown would go with a comment on the selection.
                                            setOrder(shuffled(ids));
                                            setSelected(new Set());
                                        }}
                                    >
                                        Another sample
                                    </button>
                                    <button className="small" onClick={() => setAll(true)}>
                                        Show all {scored.length}
                                    </button>
                                </div>
                            )}
                        </div>
                        {/* The comments on these answers, and the one being written: under which answers these are, beside the rubric (in view). */}
                        {(thread.length > 0 || composing) && (
                            <div className="group-details-comments">
                                <Thread
                                    items={thread}
                                    replies={ctx.model.data.replies}
                                    itemName={String}
                                    describe={(f) =>
                                        f.submissions?.length ? `on ${plural(f.submissions.length, "answer")}: ${f.submissions.map((s) => `#${blinded(s)}`).join(", ")}` : `on the answers at ${points} / ${q.weight}`
                                    }
                                    onChange={ctx.changeFeedback}
                                />
                                {composing && (
                                    <Composer
                                        placeholder={selected.size ? `About ${[...selected].map((s) => `#${blinded(s)}`).join(", ")}: e.g. “These deserve more.”` : `About the answers at ${points} / ${q.weight}…`}
                                        onSubmit={(d) => {
                                            ctx.addFeedback({ on: "spot-check", question: q.number, points, ...(selected.size ? { submissions: [...selected] } : {}) }, d);
                                            setComposing(false);
                                            setSelected(new Set());
                                        }}
                                        onCancel={() => setComposing(false)}
                                    />
                                )}
                            </div>
                        )}
                    </div>
                    {settings}
                    <div className="group-details-rubric">
                        <RubricSelection items={rubricLines} selected={new Set(counts.keys())} counts={counts} of={shown.length} score={points} weight={q.weight} compact />
                    </div>
                </div>
                <SelectRow ids={shown.map((s) => s.submission)} selected={selected} setSelected={setSelected} composing={composing} onComment={() => setComposing(true)} />
                <AnswerCards
                    q={q}
                    zoom={zoom}
                    reading={reading}
                    selected={selected}
                    setSelected={setSelected}
                    answers={shown.map(({ submission, from, confidence }) => ({
                        submission,
                        low: confidence !== null && confidence < DOUBT_THRESHOLD,
                        annotations: view === "marking" ? (q.answers.find((a) => a.submission === submission)?.annotations ?? []) : [],
                        header: from ? (
                            <>
                                Group: <GroupName title={from} />
                            </>
                        ) : (
                            <span className="muted">Graded individually</span>
                        ),
                    }))}
                />
            </div>
        </Dialog>
    );
}
