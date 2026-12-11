/**
 * Answers shown side by side, as Group Details and a spot check show them: each a card with its scan
 * (and the text the AI extracted from it), ticked to comment on several together; how they are drawn
 * (the zoom, where the extracted text goes) set in a View box and kept for next time; and over them,
 * "Select all" and Comment….
 */
import React from "react";
import type { Annotation } from "./grading/offline-format";
import { Context } from "./context";
import { ScanRegion, Transcribed } from "./components";
import { placedPieces, type QuestionModel } from "./model";

/** How big the answers are drawn (1: 320 px wide; 340 with the extracted text beside), kept for next time. */
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3;
/** The − and + keys change it by this much; the slider, by 1%. */
const ZOOM_KEY_STEP = 0.1;
const ZOOM_KEY = "grading-review.group-zoom";
const READING_KEY = "grading-review.group-reading";

/** Where the text the AI extracted from each answer is shown. */
export type ReadingMode = "over" | "beside" | "off";
const READING_MODES: [ReadingMode, string, string][] = [
    ["over", "On scan", "Each piece of the extracted text over the writing it was read from (where the AI said where it is; else under the scan)"],
    ["beside", "Beside", "The extracted text beside each scan, laid out as written"],
    ["off", "Off", "Only the scans"],
];

function keptZoom(): number {
    const z = Number(localStorage.getItem(ZOOM_KEY));
    return z >= ZOOM_MIN && z <= ZOOM_MAX ? z : 1;
}
function keptReading(): ReadingMode {
    const m = localStorage.getItem(READING_KEY);
    // "hidden" / "shown": the old checkbox's (shown is now on the scan).
    return m === "off" || m === "hidden" ? "off" : m === "beside" ? "beside" : "over";
}

/** How the answers are drawn, the View box that sets it, and the − and + keys. */
export function useAnswerView() {
    const [zoom, setZoom] = React.useState(keptZoom);
    const [reading, setReading] = React.useState<ReadingMode>(keptReading);
    const zoomTo = (z: number) => {
        const next = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(z * 100) / 100));
        localStorage.setItem(ZOOM_KEY, String(next));
        setZoom(next);
    };
    const chooseReading = (m: ReadingMode) => {
        localStorage.setItem(READING_KEY, m);
        setReading(m);
    };
    React.useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName) || (e.target as HTMLElement).isContentEditable) return;
            if (e.ctrlKey || e.metaKey || e.altKey) return;
            if (e.key === "+" || e.key === "=") zoomTo(zoom + ZOOM_KEY_STEP);
            else if (e.key === "-") zoomTo(zoom - ZOOM_KEY_STEP);
            else return;
            e.preventDefault();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    });
    const settings = (
        <fieldset className="view-settings">
            <legend>View</legend>
            <label className="zoom" title="How big the answers are drawn (− and + keys)">
                <span>Zoom</span>
                <input type="range" min={ZOOM_MIN} max={ZOOM_MAX} step={0.01} value={zoom} onChange={(e) => zoomTo(Number(e.target.value))} aria-label="Zoom" />
                <button className="quiet small zoom-level" onClick={() => zoomTo(1)} title="Back to 100%">
                    {Math.round(zoom * 100)}%
                </button>
            </label>
            <div className="reading-mode">
                <span>Extracted text</span>
                <span className="segmented" role="radiogroup" aria-label="Extracted text">
                    {READING_MODES.map(([m, label, hint]) => (
                        <button key={m} role="radio" aria-checked={reading === m} className={reading === m ? "chosen" : ""} onClick={() => chooseReading(m)} title={hint}>
                            {label}
                        </button>
                    ))}
                </span>
            </div>
        </fieldset>
    );
    return { zoom, reading, settings };
}

/** On the line over the answers: "Select all" (partly ticked when some are), and a comment on them all, or on those ticked. */
export function SelectRow({ ids, selected, setSelected, composing, onComment }: { ids: number[]; selected: Set<number>; setSelected: (s: Set<number>) => void; composing: boolean; onComment: () => void }) {
    const all = ids.length > 0 && selected.size === ids.length;
    return (
        <div className="members-select-row">
            <div className="members-select">
                <label className="members-select-all" onClick={(e) => e.stopPropagation()}>
                    <input
                        type="checkbox"
                        checked={all}
                        ref={(el) => {
                            if (el) el.indeterminate = selected.size > 0 && !all;
                        }}
                        onChange={() => setSelected(all ? new Set() : new Set(ids))}
                    />
                    {selected.size ? `${selected.size} of ${ids.length} selected` : "Select all"}
                </label>
                <button className="primary small" onClick={onComment} disabled={composing} title={selected.size ? "One comment on the answers ticked" : "A comment on them all"}>
                    {selected.size ? "Comment on selection…" : "Comment…"}
                </button>
            </div>
        </div>
    );
}

/** One answer in the grid: what is shown of it, and what goes in its footer. */
export interface CardAnswer {
    submission: number;
    /** Outlined in red (the AI is of low confidence in it). */
    low?: boolean;
    annotations: Annotation[];
    /** Over the scan (a spot check: its group). */
    header?: React.ReactNode;
    footer?: React.ReactNode;
}

/** The answers, side by side, each a card with its scan and extracted text; a click on one ticks it. */
export function AnswerCards({
    q,
    answers,
    zoom,
    reading,
    selected,
    setSelected,
}: {
    q: QuestionModel;
    answers: CardAnswer[];
    zoom: number;
    reading: ReadingMode;
    selected: Set<number>;
    setSelected: React.Dispatch<React.SetStateAction<Set<number>>>;
}) {
    const ctx = React.useContext(Context);
    const toggle = (s: number) =>
        setSelected((x) => {
            const next = new Set(x);
            next.has(s) ? next.delete(s) : next.add(s);
            return next;
        });
    const blinded = (s: number) => q.review?.answers.find((a) => a.submission === s)?.blinded ?? s;
    const itemOf = (key: number) => {
        const i = q.items.find((x) => x.key === key);
        return i ? { number: i.number, description: i.description } : null;
    };
    return (
        <div className="group-members" style={{ "--member-width": `${Math.round((reading === "beside" ? 340 : 320) * zoom)}px` } as React.CSSProperties}>
            {answers.map(({ submission, low, annotations, header, footer }) => {
                const review = q.review?.answers.find((a) => a.submission === submission);
                const where = review?.where ?? [];
                const on = selected.has(submission);
                const said = review?.transcription?.verbatim?.trim() ? review.transcription.verbatim : null;
                // On the scan when the AI said where each piece is; else (and beside) as text.
                const placed = reading === "over" ? placedPieces(review)?.pieces : undefined;
                const overlaid = !!placed?.length;
                return (
                    <article key={submission} className={`group-member${low ? " doubtful" : ""}${on ? " selected" : ""}`} onClick={() => toggle(submission)}>
                        {header && <header className="member-head">{header}</header>}
                        <div className={`member-body${reading === "beside" ? " with-reading" : ""}`}>
                            <div className="member-scans">
                                <input
                                    type="checkbox"
                                    className="member-check"
                                    checked={on}
                                    onChange={() => toggle(submission)}
                                    onClick={(e) => e.stopPropagation()}
                                    aria-label={`Select submission ${blinded(submission)}`}
                                />
                                {where.length ? (
                                    where.map((w, k) => (
                                        <ScanRegion
                                            key={k}
                                            pdf={ctx.pdf}
                                            where={w}
                                            region={k}
                                            annotations={annotations.filter((n) => n.region === k)}
                                            pins={[]}
                                            item={itemOf}
                                            label={`Submission ${blinded(submission)}'s answer to question ${q.number}`}
                                            picking={false}
                                            onPick={() => undefined}
                                            onShowPage={() => ctx.showPage(w.pdf_page, w)}
                                            urgent
                                            badge={`#${blinded(submission)} p. ${w.pdf_page}`}
                                            pieces={overlaid ? placed!.filter((p) => (p.region ?? 0) === k) : undefined}
                                        />
                                    ))
                                ) : (
                                    <div className="scan-placeholder small">No place in the PDF for submission {submission}.</div>
                                )}
                            </div>
                            {(reading === "beside" || (reading === "over" && !overlaid)) && (
                                // As the student wrote it, beside the scan (or under it, when it can't go on it); selectable text, not a tick.
                                <div
                                    className={`member-reading${reading === "over" ? " below" : ""}`}
                                    title={reading === "over" ? "The extracted text, as written: the AI didn't say where on the scan each piece is" : "The extracted text, as written"}
                                    onClick={(e) => e.stopPropagation()}
                                >
                                    {said ? (
                                        <div className="transcribed">
                                            <Transcribed text={said} />
                                        </div>
                                    ) : (
                                        <span className="muted">No transcription.</span>
                                    )}
                                </div>
                            )}
                        </div>
                        {footer && <footer>{footer}</footer>}
                    </article>
                );
            })}
        </div>
    );
}
