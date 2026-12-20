/**
 * The review page's pieces: a grade as the grading site shows one, an answer's scan, the transcription,
 * feedback threads, and the box to write feedback in.
 */
import React from "react";
import { GsMarkdown } from "./grading/markdown";
import { AnnotationMarks, ANNOTATION_LABELS, regionBounds, RegionView, type Front, type Layering } from "./grading/region-view";
import type { Annotation, ItemRef } from "./grading/offline-format";
import { awaitingReply, repliesTo, type Feedback, type Reply, type ReviewAnswer, type TranscriptionPiece } from "./formats";
import type { ItemInfo, QuestionModel, ResolvedGrade } from "./model";
import { renderCrop, type OpenPdf, type RegionCrop, type Template, type TemplateRect } from "./pdf";
import { Context } from "./context";
import { copyText, download } from "./files";

/** Whether what is drawn is in a dialog over the page. */
const InDialog = React.createContext(false);

export const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
const when = (iso: string) => {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
        ? ""
        : d.toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
          });
};

/**
 * A part of the page that can't be shown says so, in place, rather than taking the whole page
 * down (and the reviewer's unsent feedback with it). `resetKey` (the agent's revision) tries again.
 */
export class PartBoundary extends React.Component<{ children: React.ReactNode; resetKey: unknown; what: string }, { error: Error | null; key: unknown }> {
    state: { error: Error | null; key: unknown } = {
        error: null,
        key: this.props.resetKey,
    };
    static getDerivedStateFromError(error: Error) {
        return { error };
    }
    static getDerivedStateFromProps(props: { resetKey: unknown }, state: { error: Error | null; key: unknown }) {
        return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
    }
    render() {
        if (this.state.error) {
            return (
                <div className="banner bad part-error">
                    {this.props.what} can't be shown ({this.state.error.message}). The rest of the page still works; the AI's next revision tries again.
                </div>
            );
        }
        return this.props.children;
    }
}

/**
 * A tag saying something changed ("changed since you approved") that opens, below it, what did:
 * `lines`, one change each.
 */
export function WhatChanged({ label, lines, className }: { label: string; lines: string[]; className: string }) {
    const [open, setOpen] = React.useState(false);
    return (
        <span className="what-changed-wrap">
            <button
                className={`${className} tag-button`}
                aria-expanded={open}
                title={lines.join("\n")}
                onClick={(e) => {
                    // Not the link or row it may be in.
                    e.stopPropagation();
                    e.preventDefault();
                    setOpen((o) => !o);
                }}
            >
                {label} {open ? "▴" : "▾"}
            </button>
            {open && (
                <ul
                    className="what-changed"
                    onClick={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                    }}
                >
                    {lines.map((l, k) => (
                        <li key={k}>{l}</li>
                    ))}
                </ul>
            )}
        </span>
    );
}

/** Reviewed or not, in words (Unreviewed / ✓ Reviewed / ⟳ Changed since reviewed): a pill that toggles it, or (without `onToggle`) just says it. */
export function ReviewedToggle({ state, onToggle, changes }: { state: "yes" | "changed" | "no"; onToggle?: () => void; changes?: string[] }) {
    const words = state === "yes" ? "✓ Reviewed" : state === "changed" ? "⟳ Changed since reviewed" : "Unreviewed";
    // Changed: what did, opened from beside it.
    const what = state === "changed" && changes ? <WhatChanged className="tag warn" label="what changed" lines={changes} /> : null;
    // Without onToggle: just the status (reviewing is done in the details).
    if (!onToggle)
        return (
            <>
                <span className={`reviewed-toggle status ${state}`}>{words}</span>
                {what}
            </>
        );
    return (
        <>
        <button
            className={`reviewed-toggle ${state}`}
            role="checkbox"
            aria-checked={state === "yes"}
            onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                onToggle();
            }}
            title={state === "yes" ? "Click to mark it unreviewed" : state === "changed" ? "The AI changed it since you reviewed it: click to mark it reviewed again" : "Click to mark it reviewed"}
        >
            {words}
        </button>
        {what}
        </>
    );
}

/** A grade: its rubric items with their points, the adjustment, the comment, and the score. */
/** A rubric item, as the whole-rubric view takes it. */
export interface RubricLine {
    key: string | number;
    number: number;
    points: number;
    description: string;
}

/**
 * The whole rubric as the grading site shows it — every item, those applied highlighted and
 * ticked — with the score: to see a grade in its rubric. `missing`: items named that the rubric
 * doesn't have.
 */
export function RubricSelection(props: {
    items: RubricLine[];
    selected: ReadonlySet<string | number>;
    score?: number | null;
    weight: number;
    missing?: string[];
    adjustment?: number | null;
    compact?: boolean;
    /** For several answers: how many of them (`of`) get each item; an item not all of them get says how many. */
    counts?: Map<string | number, number>;
    of?: number;
}) {
    const { items, selected } = props;
    return (
        <div className={`rubric-selection${props.compact ? " compact" : ""}`}>
            {props.score !== undefined && (
                <div className="selection-score">
                    Score: <strong>{props.score ?? "—"}</strong> / {props.weight} pts
                </div>
            )}
            <ol className="selection-items">
                {items.map((i) => {
                    const on = selected.has(i.key);
                    return (
                        <li key={i.key} className={on ? "applied" : ""} aria-checked={on} role="checkbox" aria-readonly>
                            <span className="sel-key">{i.number}</span>
                            <span className="sel-points">{signed(i.points)}</span>
                            <span className="sel-description">
                                <GsMarkdown text={i.description} />
                            </span>
                            <span className="sel-tick">{on ? (props.counts && props.of && (props.counts.get(i.key) ?? 0) < props.of ? `${props.counts.get(i.key) ?? 0} of ${props.of}` : "✓") : ""}</span>
                        </li>
                    );
                })}
                {(props.missing ?? []).map((m) => (
                    <li key={`missing-${m}`} className="applied missing">
                        <span className="sel-key">?</span>
                        <span className="sel-points" />
                        <span className="sel-description">“{m}”</span>
                        <span className="tag bad">not in the rubric</span>
                    </li>
                ))}
                {props.adjustment ? (
                    <li className="applied adjustment">
                        <span className="sel-key" />
                        <span className="sel-points">{signed(props.adjustment)}</span>
                        <span className="sel-description">point adjustment</span>
                        <span className="sel-tick">✓</span>
                    </li>
                ) : null}
            </ol>
        </div>
    );
}

export function GradeView({ grade, score, q, from }: { grade: ResolvedGrade | null; score: number | null; q: QuestionModel; from?: "own" | "group" | null }) {
    if (!grade) {
        return <p className="muted">Not graded.</p>;
    }
    return (
        <div className={`grade${from === "group" ? " from-group" : ""}`}>
            <div className="grade-score">
                <strong>{score ?? "—"}</strong> / {q.weight}
                {from === "own" && <span className="tag own">graded individually</span>}
                {from === "group" && <span className="tag">group's grade</span>}
                {grade.confidence !== null && <Confidence value={grade.confidence} label="grade" />}
            </div>
            <RubricSelection items={q.items} selected={new Set(grade.items.map((i) => i.key))} weight={q.weight} missing={grade.unknown} adjustment={grade.adjustment} />
            {!grade.items.length && !grade.unknown.length && <p className="unknown">No rubric item applied: not graded.</p>}
            {grade.comment && (
                <div className="grade-comment" title="The comment the student sees">
                    <GsMarkdown text={grade.comment} />
                </div>
            )}
        </div>
    );
}

export function Confidence({ value, label, title }: { value: number; label: string; title?: string }) {
    return (
        <span className={`confidence${value < 0.8 ? " low" : ""}`} title={title ?? `The AI's confidence in the ${label}`}>
            {label} {Math.round(value * 100)}%
        </span>
    );
}

/** The question's rubric as the grading site's rubric shows it (as the review page's rubric does), with how many answers get each item. */
export function RubricTable({ q }: { q: QuestionModel }) {
    const counts = new Map<number, number>();
    for (const a of q.answers) for (const i of a.grade?.items ?? []) counts.set(i.key, (counts.get(i.key) ?? 0) + 1);
    return (
        <ol className="gs-rubric readonly">
            {q.items.map((i) => (
                <li key={i.key} className="gs-item">
                    <span className="gs-key">{i.number}</span>
                    <span className="gs-points">
                        {signed(i.points)} <span>pts</span>
                    </span>
                    <span className="gs-desc">
                        <GsMarkdown text={i.description} />
                    </span>
                    <span className="gs-tags"></span>
                    <span className="gs-count muted">{plural(counts.get(i.key) ?? 0, "answer")}</span>
                </li>
            ))}
        </ol>
    );
}

/** A transcription, typeset, as written or tidied, or its LaTeX. */
export function TranscriptionView({ t }: { t: ReviewAnswer["transcription"] }) {
    const [mode, setMode] = React.useState<"verbatim" | "cleaned" | "source">("verbatim");
    if (!t || !t.verbatim?.trim()) {
        return <p className="muted transcription">No transcription.</p>;
    }
    const text = mode === "cleaned" && t.cleaned ? t.cleaned : t.verbatim;
    return (
        <div className="transcription">
            <div className="tabs" role="tablist">
                <button role="tab" aria-selected={mode === "verbatim"} onClick={() => setMode("verbatim")} title="As written, line for line">
                    As written
                </button>
                {t.cleaned && (
                    <button role="tab" aria-selected={mode === "cleaned"} onClick={() => setMode("cleaned")} title="The same, with only spacing tidied">
                        Tidied
                    </button>
                )}
                <button role="tab" aria-selected={mode === "source"} onClick={() => setMode("source")} title="The LaTeX the AI wrote">
                    LaTeX
                </button>
                {t.confidence !== undefined && <Confidence value={t.confidence} label="reading" />}
            </div>
            {mode === "source" ? (
                <pre className="source">{t.cleaned ? `As written:\n${t.verbatim}\n\nTidied:\n${t.cleaned}` : t.verbatim}</pre>
            ) : (
                <div className="transcribed">
                    <Transcribed text={text} />
                </div>
            )}
        </div>
    );
}

/**
 * A transcription laid out as the student wrote it: line for line, and in a line, writing set apart
 * on the page (a tab, or three spaces or more, between) set apart here too; a line that starts with
 * one starts to the right.
 */
export function Transcribed({ text }: { text: string }) {
    const GAP = /\t+| {3,}/;
    return (
        <>
            {text
                .replace(/\r\n/g, "\n")
                .trim()
                .split("\n")
                .map((line, k) => {
                    const pieces = line.split(GAP).filter((p) => p.trim());
                    if (!pieces.length) return <div key={k} className="tline blank" />;
                    return (
                        <div key={k} className={`tline${/^(\t| {3,})/.test(line) ? " indented" : ""}`}>
                            {pieces.map((p, j) => (
                                <div key={j} className="tpiece">
                                    <GsMarkdown text={p.trim()} />
                                </div>
                            ))}
                        </div>
                    );
                })}
        </>
    );
}

/** The shape (width / height) a region is drawn in, its margin included (as RegionView draws it). */
export function regionAspect(rect: { x1: number; x2: number; y1: number; y2: number }, page: { width: number; height: number }) {
    const b = regionBounds(rect, page);
    return (b.width + 2 * b.m) / (b.height + 2 * b.m);
}

/** Where the reviewer pinned feedback on an answer: its number in the answer's feedback, at its place. */
export interface PinMark {
    n: number;
    region: number;
    at: [number, number];
    open: boolean;
}

/** One region of an answer's scan, rendered when it comes into view, with the annotations and the reviewer's pins. */
export function ScanRegion(props: {
    pdf: OpenPdf | null;
    where: NonNullable<ReviewAnswer["where"]>[number];
    region: number;
    annotations: Annotation[];
    pins: PinMark[];
    item: (key: number) => { number: number; description: string } | null;
    label: string;
    picking: boolean;
    onPick: (region: number, at: [number, number]) => void;
    onShowPage: () => void;
    /** Drawn ahead of the others waiting (in a dialog over the page). */
    urgent?: boolean;
    /** In place of the page button: a badge in the upper left (e.g. "#6 p. 11") that shows the page. */
    badge?: string;
    /** The extracted text, drawn where it is on the scan (this region's pieces). */
    pieces?: TranscriptionPiece[];
}) {
    const { pdf, where } = props;
    const holder = React.useRef<HTMLDivElement>(null);
    const [visible, setVisible] = React.useState(false);
    const [crop, setCrop] = React.useState<RegionCrop | null>(null);
    const [error, setError] = React.useState<string | null>(null);
    const overlaySizes = useOverlaySizes();
    React.useEffect(() => {
        const el = holder.current;
        if (!el) return;
        // Measured against what scrolls them (a dialog's answers, a dialog, the page's pane), so they are drawn a little before they come into view.
        const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), {
            root: el.closest(".group-members, .dialog-body, main"),
            rootMargin: "600px",
        });
        observer.observe(el);
        return () => observer.disconnect();
    }, []);
    React.useEffect(() => {
        if (!pdf || !visible) return;
        let live = true;
        if (where.pdf_page < 1 || where.pdf_page > pdf.pages) {
            setError(`Page ${where.pdf_page} isn't in the PDF (it has ${pdf.pages}).`);
            return;
        }
        const pixels = Math.min(1800, Math.round(720 * Math.max(1.5, window.devicePixelRatio || 1)));
        renderCrop(pdf, where.pdf_page, where, pixels, props.urgent).then(
            (c) => live && setCrop(c),
            (e) => live && setError(String(e?.message ?? e)),
        );
        return () => {
            live = false;
        };
    }, [pdf, visible, where, props.urgent]);
    return (
        <div ref={holder} className={`scan${props.picking ? " picking" : ""}`}>
            {crop ? (
                <RegionView
                    rect={where}
                    page={crop.page}
                    image={crop}
                    annotations={props.annotations}
                    item={props.item}
                    label={props.label}
                    onPick={props.picking ? (fx, fy) => props.onPick(props.region, [fx, fy]) : undefined}
                    beneath={props.pieces?.length ? (g, layering) => <ReadingOverlay pieces={props.pieces!} {...g} {...layering} sizes={overlaySizes} /> : undefined}
                >
                    {({ px, py, fs }) =>
                        props.pins.map((p) => (
                            <g key={p.n} className="pin" opacity={p.open ? 1 : 0.45}>
                                <circle cx={px(p.at[0])} cy={py(p.at[1])} r={fs * 0.75} fill="#2563eb" stroke="#fff" strokeWidth={fs * 0.12} />
                                <text x={px(p.at[0])} y={py(p.at[1])} fontSize={fs * 0.95} fill="#fff" textAnchor="middle" dominantBaseline="central" fontWeight={700}>
                                    {p.n}
                                </text>
                            </g>
                        ))
                    }
                </RegionView>
            ) : (
                <div className={`scan-placeholder${pdf ? " shaped" : ""}`} style={pdf ? { aspectRatio: regionAspect(where, pdf.pageSize) } : undefined}>
                    {error ?? (pdf ? "Drawing…" : "Open the PDF to see the scan.")}
                </div>
            )}
            {props.badge ? (
                <button
                    className="scan-badge"
                    onClick={(e) => {
                        e.stopPropagation();
                        props.onShowPage();
                    }}
                    title="Show the whole page"
                >
                    <EyeIcon /> {props.badge}
                </button>
            ) : (
                crop && (
                    <button className="page-button" onClick={props.onShowPage} title="Show the whole page">
                        <EyeIcon /> p. {where.pdf_page}
                    </button>
                )
            )}
        </div>
    );
}

/**
 * Points out things on the page: scrolls `to` into view if it isn't (smoothly, as little as
 * needed), and blinks the border of each of `targets` (by default `to`) a few times.
 */
export function flash(to: Element, targets: Element[] = [to]) {
    const r = to.getBoundingClientRect();
    const inView = r.top >= 0 && r.bottom <= window.innerHeight;
    if (!inView || !isVisibleIn(to)) to.scrollIntoView({ behavior: "smooth", block: "nearest" });
    for (const t of targets) {
        t.classList.remove("flash");
        void (t as HTMLElement).offsetWidth; // restart the blinking if it is already blinking
        t.classList.add("flash");
        t.addEventListener("animationend", () => t.classList.remove("flash"), { once: true });
    }
}

/** Whether all of `el` can be seen in what scrolls it. */
function isVisibleIn(el: Element): boolean {
    const r = el.getBoundingClientRect();
    for (let up = el.parentElement; up; up = up.parentElement) {
        const y = getComputedStyle(up).overflowY;
        if (y === "auto" || y === "scroll") {
            const u = up.getBoundingClientRect();
            if (r.top < u.top || r.bottom > u.bottom) return false;
        }
    }
    return true;
}

/** An eye, in the text's colour: "look at the whole page". */
export function EyeIcon() {
    return (
        <svg className="eye-icon" viewBox="0 0 16 16" width="1.15em" height="1.15em" aria-hidden="true">
            <path d="M1 8c1.8-3.3 4.3-5 7-5s5.2 1.7 7 5c-1.8 3.3-4.3 5-7 5S2.8 11.3 1 8z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
            <circle cx="8" cy="8" r="2.3" fill="currentColor" />
        </svg>
    );
}

/** The drawn sizes of an overlay's pieces (by `<index>|<text>`), kept by what owns the pieces, so every drawing of them lays them out alike. */
export interface OverlaySizes {
    sizes: ReadonlyMap<string, { w: number; h: number }>;
    report: (key: string, w: number, h: number) => void;
}

export function useOverlaySizes(): OverlaySizes {
    const [sizes, setSizes] = React.useState<ReadonlyMap<string, { w: number; h: number }>>(new Map());
    const report = React.useCallback((key: string, w: number, h: number) => {
        setSizes((old) => {
            const was = old.get(key);
            if (was && Math.abs(was.w - w) < 0.5 && Math.abs(was.h - h) < 0.5) return old;
            return new Map(old).set(key, { w, h });
        });
    }, []);
    return { sizes, report };
}

/**
 * Where each piece goes: centred on its box, then, where pieces overlap, pushed apart — along the
 * way they overlap least (lines stacked too close move up and down; pieces side by side, sideways),
 * each by half, until none overlap (or it stops getting better). Pieces not yet measured stay put.
 */
function layoutPieces(pieces: TranscriptionPiece[], px: (f: number) => number, py: (f: number) => number, fs: number, sizes: ReadonlyMap<string, { w: number; h: number }>) {
    const gap = fs * 0.15;
    const at = pieces.map((p, k) => {
        const size = sizes.get(`${k}|${p.text}`);
        return { x: (px(p.box[0]) + px(p.box[2])) / 2, y: (py(p.box[1]) + py(p.box[3])) / 2, w: size?.w ?? 0, h: size?.h ?? 0 };
    });
    for (let round = 0; round < 60; round++) {
        let moved = false;
        for (let i = 0; i < at.length; i++) {
            for (let j = i + 1; j < at.length; j++) {
                const a = at[i];
                const b = at[j];
                if (!a.w || !b.w) continue;
                const ox = (a.w + b.w) / 2 + gap - Math.abs(a.x - b.x);
                const oy = (a.h + b.h) / 2 + gap - Math.abs(a.y - b.y);
                if (ox <= 0 || oy <= 0) continue;
                moved = true;
                if (oy <= ox) {
                    // The one higher up (or first, level) goes up.
                    const up = a.y < b.y || (a.y === b.y && i < j) ? a : b;
                    const down = up === a ? b : a;
                    up.y -= oy / 2;
                    down.y += oy / 2;
                } else {
                    const left = a.x < b.x || (a.x === b.x && i < j) ? a : b;
                    const right = left === a ? b : a;
                    left.x -= ox / 2;
                    right.x += ox / 2;
                }
            }
        }
        if (!moved) break;
    }
    return at;
}

/**
 * The extracted text drawn on the scan: each piece typeset over the handwriting it was read from, about as
 * big as the writing (the box's height; boxes are rough, often a little small, so no smaller than
 * 1.4 times the annotations' text), centred on its box, and pushed off the others it would overlap.
 */
export function ReadingOverlay({ pieces, px, py, fs, only, except, onHover, sizes }: { pieces: TranscriptionPiece[]; px: (f: number) => number; py: (f: number) => number; fs: number; sizes: OverlaySizes } & Layering) {
    const at = layoutPieces(pieces, px, py, fs, sizes.sizes);
    if (spillsOver(pieces, at, px, py, fs)) {
        // Nothing overlaps in the flowed text, so nothing is brought on top of the rest.
        return only !== undefined ? null : <FlowedReading pieces={pieces} px={px} py={py} fs={fs} onHover={onHover} />;
    }
    return (
        <g className="reading-overlay">
            {pieces.map((p, k) => {
                if ((only !== undefined && k !== only) || k === except) return null;
                const key = `${k}|${p.text}`;
                return <OverlayPiece key={key} piece={p} cx={at[k].x} cy={at[k].y} px={px} py={py} fs={fs} onSize={(w, h) => sizes.report(key, w, h)} onEnter={() => onHover?.(k)} onLeave={() => onHover?.(null)} />;
            })}
        </g>
    );
}

/**
 * Whether the pieces, laid out, run off the region (beyond where their own boxes reach, with a
 * little room): too much text to lay out piece by piece. Not until every piece is measured.
 */
function spillsOver(pieces: TranscriptionPiece[], at: { x: number; y: number; w: number; h: number }[], px: (f: number) => number, py: (f: number) => number, fs: number) {
    if (!at.length || at.some((a) => !a.w)) return false;
    const room = fs * 0.75;
    const left = Math.min(px(0), ...pieces.map((p) => px(p.box[0]))) - room;
    const right = Math.max(px(1), ...pieces.map((p) => px(p.box[2]))) + room;
    const top = Math.min(py(0), ...pieces.map((p) => py(p.box[1]))) - room;
    const bottom = Math.max(py(1), ...pieces.map((p) => py(p.box[3]))) + room;
    return at.some((a) => a.x - a.w / 2 < left || a.x + a.w / 2 > right || a.y - a.h / 2 < top || a.y + a.h / 2 > bottom);
}

/**
 * The pieces as paragraphs, in their order: a piece continues the paragraph of the one before
 * unless it starts well below it (a gap of more than a line's height), or is display math.
 */
function paragraphs(pieces: TranscriptionPiece[]): { k: number; text: string }[][] {
    const heights = pieces.map((p) => p.box[3] - p.box[1]).sort((a, b) => a - b);
    const line = heights[Math.floor(heights.length / 2)] ?? 0;
    const out: { k: number; text: string }[][] = [];
    pieces.forEach((p, k) => {
        const before = pieces[k - 1];
        const display = /^\s*\$\$\$/.test(p.text) || (before && /\$\$\$\s*$/.test(before.text));
        if (!before || display || p.box[1] - before.box[3] > line) out.push([]);
        out[out.length - 1].push({ k, text: p.text.replace(/\s*\n\s*/g, " ") });
    });
    return out;
}

/**
 * Much extracted text, as paragraphs flowing over the whole region (wrapped, its math inline), as
 * big as fits in it: from about the writing's size, made smaller until it fits, but never smaller
 * than the comments' text (it then runs on below the region).
 */
function FlowedReading({ pieces, px, py, fs, onHover }: { pieces: TranscriptionPiece[]; px: (f: number) => number; py: (f: number) => number; fs: number; onHover?: (k: number | null) => void }) {
    const x = Math.min(px(0), ...pieces.map((p) => px(p.box[0])));
    const y = Math.min(py(0), ...pieces.map((p) => py(p.box[1])));
    const w = Math.max(px(1), ...pieces.map((p) => px(p.box[2]))) - x;
    const h = Math.max(py(1), ...pieces.map((p) => py(p.box[3]))) - y;
    const heights = pieces.map((p) => py(p.box[3]) - py(p.box[1])).sort((a, b) => a - b);
    const start = Math.min(Math.max(heights[Math.floor(heights.length / 2)] ?? fs, fs * 1.2), fs * 2.4);
    const min = fs * 0.9;
    const [size, setSize] = React.useState(start);
    const ref = React.useRef<HTMLDivElement>(null);
    React.useLayoutEffect(() => setSize(start), [start, w, h]);
    React.useLayoutEffect(() => {
        const el = ref.current;
        if (!el || !el.offsetHeight || el.offsetHeight <= h || size <= min) return;
        // The text's height goes about with the square of its size (taller lines, and more of them).
        setSize(Math.max(min, size * Math.sqrt(h / el.offsetHeight) * 0.97));
    }, [size, h, min]);
    const text = paragraphs(pieces);
    return (
        <g className="reading-overlay">
            <foreignObject x={x} y={y} width={w} height={h} overflow="visible">
                <div ref={ref} className="overlay-flow" style={{ fontSize: size }} onMouseLeave={() => onHover?.(null)}>
                    {text.map((para, n) => (
                        <div key={n} className="overlay-para">
                            {para.map(({ k, text }) => (
                                <span key={k} className="overlay-run" onMouseEnter={() => onHover?.(k)}>
                                    <GsMarkdown text={text} />{" "}
                                </span>
                            ))}
                        </div>
                    ))}
                </div>
            </foreignObject>
        </g>
    );
}

/**
 * One piece of the extracted text, centred at (`cx`, `cy`): as tall as its box (within limits), then,
 * once drawn, made smaller if it runs much wider than the box (a tall box round a figure, a fraction),
 * but never smaller than the comments' text. Says how big it is drawn (`onSize`), for the layout.
 */
function OverlayPiece({
    piece,
    cx,
    cy,
    px,
    py,
    fs,
    onSize,
    onEnter,
    onLeave,
}: {
    piece: TranscriptionPiece;
    cx: number;
    cy: number;
    px: (f: number) => number;
    py: (f: number) => number;
    fs: number;
    onSize: (w: number, h: number) => void;
    onEnter: () => void;
    onLeave: () => void;
}) {
    const p = piece;
    const w = px(p.box[2]) - px(p.box[0]);
    const h = py(p.box[3]) - py(p.box[1]);
    const start = Math.min(Math.max(h, fs * 1.4), fs * 3.2);
    const [size, setSize] = React.useState(start);
    const ref = React.useRef<HTMLDivElement>(null);
    /** Whether it is drawn at the size it fits at: only then is its size told (the layout, and whether to flow the text, go by it). */
    const settled = React.useRef(false);
    React.useLayoutEffect(() => {
        const el = ref.current;
        if (!el || !el.offsetWidth) return;
        // Measured at the size it starts at (its width, in the drawing's units).
        const natural = (el.offsetWidth * start) / size;
        const fit = Math.max(fs * 0.9, Math.min(start, (start * w * 1.15) / natural));
        settled.current = Math.abs(fit - size) <= fs * 0.05;
        if (!settled.current) setSize(fit);
        // Again once drawn at that size: it then fits, and is settled.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [start, w, fs, size]);
    React.useLayoutEffect(() => {
        const el = ref.current;
        if (el && el.offsetWidth && settled.current) onSize(el.offsetWidth, el.offsetHeight);
    });
    // Room enough for the text, centred on (cx, cy).
    const W = fs * 60;
    const H = Math.max(size, start) * 3;
    return (
        <foreignObject x={cx - W / 2} y={cy - H / 2} width={W} height={H} overflow="visible">
            <div className="overlay-place">
                <div ref={ref} className="overlay-piece" style={{ fontSize: size }} onMouseEnter={onEnter} onMouseLeave={onLeave}>
                    <GsMarkdown text={p.text} />
                </div>
            </div>
        </foreignObject>
    );
}

/** What is drawn on an answer's region on the whole page: its annotations and its extracted text (where the AI placed it). */
export interface PageMarks {
    annotations: Annotation[];
    item: (key: number) => { number: number; description: string } | null;
    pieces: TranscriptionPiece[];
    /** Its extracted text, as written (shown above the page when the AI didn't place it). */
    text: string | null;
}

const PAGE_ANNOTATIONS_KEY = "grading-review.page-annotations";
const PAGE_TEXT_KEY = "grading-review.page-text";

/** A whole page, with a region outlined, and on it the answer's annotations and extracted text (each can be turned off; kept for next time). */
export function PageView({ pdf, page, rect, marks, onClose }: { pdf: OpenPdf; page: number; rect: { x1: number; x2: number; y1: number; y2: number } | null; marks: PageMarks | null; onClose: () => void }) {
    const [crop, setCrop] = React.useState<RegionCrop | null>(null);
    React.useEffect(() => {
        renderCrop(pdf, page, null, 1400, true).then(setCrop, () => undefined);
    }, [pdf, page]);
    const [showAnnotations, setShowAnnotations] = React.useState(() => localStorage.getItem(PAGE_ANNOTATIONS_KEY) !== "off");
    const [showText, setShowText] = React.useState(() => localStorage.getItem(PAGE_TEXT_KEY) !== "off");
    const toggle = (key: string, on: boolean, set: (on: boolean) => void) => {
        localStorage.setItem(key, on ? "on" : "off");
        set(on);
    };
    const [front, setFront] = React.useState<Front>(null);
    const overlaySizes = useOverlaySizes();
    const hover = (layer: "text" | "annotation") => (k: number | null) => setFront(k === null ? null : { layer, k });
    // The answer's region in view once the page is drawn: in the middle, or from its top if it is taller than most of the view.
    const region = React.useRef<SVGRectElement>(null);
    React.useEffect(() => {
        const el = region.current;
        if (!el) return;
        el.scrollIntoView({ block: el.getBoundingClientRect().height > window.innerHeight * 0.7 ? "start" : "center" });
    }, [crop]);
    const geometry = crop && rect ? regionBounds(rect, crop.page) : null;
    const g =
        geometry && crop
            ? {
                  px: (fx: number) => geometry.left + fx * geometry.width,
                  py: (fy: number) => geometry.top + fy * geometry.height,
                  fs: crop.page.width / 62,
              }
            : null;
    const unplaced = !!marks && !marks.pieces.length && !!marks.text?.trim();
    // What is drawn on the page, under the header.
    const toggles = marks && (
        <div className="page-toggles">
            <label title={marks.annotations.length ? "The AI's annotations on the answer, as the grading site will draw them" : "The answer has no annotations"}>
                <input
                    type="checkbox"
                    checked={showAnnotations && marks.annotations.length > 0}
                    disabled={!marks.annotations.length}
                    onChange={(e) => toggle(PAGE_ANNOTATIONS_KEY, e.target.checked, setShowAnnotations)}
                />{" "}
                Annotations
            </label>
            <label
                title={marks.pieces.length ? "The text the AI extracted, over the writing it was read from" : unplaced ? "The text the AI extracted, here (it didn't say where on the scan it is)" : "No extracted text"}
            >
                <input type="checkbox" checked={showText && (marks.pieces.length > 0 || unplaced)} disabled={!marks.pieces.length && !unplaced} onChange={(e) => toggle(PAGE_TEXT_KEY, e.target.checked, setShowText)} />{" "}
                Extracted text
            </label>
        </div>
    );
    // Extracted text the AI didn't place on the scan: first thing, above the page.
    const above = unplaced && showText && (
        <div className="page-unplaced member-reading below">
            <div className="transcribed">
                <Transcribed text={marks.text!} />
            </div>
        </div>
    );
    return (
        <Dialog title={`Page ${page} of the PDF`} onClose={onClose} wide back="Back to where you were (Esc)" bar={toggles}>
            {above}
            {crop ? (
                <svg className="page-view" viewBox={`0 0 ${crop.page.width} ${crop.page.height}`} onMouseLeave={() => setFront(null)}>
                    <image href={crop.url} x={0} y={0} width={crop.page.width} height={crop.page.height} />
                    {rect && (
                        <rect
                            ref={region}
                            className="page-region"
                            x={(rect.x1 / 100) * crop.page.width}
                            y={(rect.y1 / 100) * crop.page.height}
                            width={((rect.x2 - rect.x1) / 100) * crop.page.width}
                            height={((rect.y2 - rect.y1) / 100) * crop.page.height}
                            fill="rgba(37, 99, 235, 0.06)"
                            stroke="#2563eb"
                            strokeWidth={crop.page.width / 300}
                        />
                    )}
                    {g && marks && showText && marks.pieces.length > 0 && (
                        <ReadingOverlay pieces={marks.pieces} {...g} except={front?.layer === "text" ? front.k : undefined} onHover={hover("text")} sizes={overlaySizes} />
                    )}
                    {g && marks && showAnnotations && (
                        <AnnotationMarks annotations={marks.annotations} item={marks.item} {...g} except={front?.layer === "annotation" ? front.k : undefined} onHover={hover("annotation")} />
                    )}
                    {/* What the pointer is on, again on top. */}
                    {g && marks && showText && front?.layer === "text" && <ReadingOverlay pieces={marks.pieces} {...g} only={front.k} onHover={hover("text")} sizes={overlaySizes} />}
                    {g && marks && showAnnotations && front?.layer === "annotation" && <AnnotationMarks annotations={marks.annotations} item={marks.item} {...g} only={front.k} onHover={hover("annotation")} />}
                </svg>
            ) : (
                // The page's shape while it is drawn, so the dialog doesn't change size when it comes.
                <div className="page-placeholder" style={{ aspectRatio: pdf.pageSize.width / pdf.pageSize.height }} />
            )}
        </Dialog>
    );
}

/**
 * A file the page makes, offered alike everywhere: Download, Copy to clipboard, and View (in a text
 * area, to read or select from). `text`: its contents, or a function giving them at the moment they
 * are taken (a time stamp, say). `onTaken`: it was downloaded or copied.
 */
export function FileActions({
    name,
    text,
    type = "application/json",
    disabled = false,
    primary = true,
    onTaken,
}: {
    name: string;
    text: string | (() => string);
    type?: string;
    disabled?: boolean;
    primary?: boolean;
    onTaken?: () => void;
}) {
    const [done, setDone] = React.useState<"downloaded" | "copied" | null>(null);
    const [viewing, setViewing] = React.useState(false);
    const get = () => (typeof text === "function" ? text() : text);
    const took = (how: "downloaded" | "copied") => {
        setDone(how);
        setTimeout(() => setDone((d) => (d === how ? null : d)), 2500);
        onTaken?.();
    };
    return (
        <div className={`file-actions${primary ? " main" : ""}${viewing && !disabled ? " viewing" : ""}`}>
            <div className="file-bar" role="group" aria-label={name}>
                <span className="file-name">{name}</span>
                <button
                    disabled={disabled}
                    onClick={() => {
                        download(name, get(), type);
                        took("downloaded");
                    }}
                >
                    {done === "downloaded" ? "✓ Downloaded" : "Download"}
                </button>
                <button disabled={disabled} onClick={() => copyText(get()).then((ok) => ok && took("copied"))}>
                    {done === "copied" ? "✓ Copied" : "Copy to clipboard"}
                </button>
                <button disabled={disabled} className={viewing ? "chosen" : undefined} aria-pressed={viewing} onClick={() => setViewing((v) => !v)}>
                    View
                </button>
            </div>
            {viewing && !disabled && <textarea className="file-view" readOnly spellCheck={false} rows={16} value={get()} aria-label={name} />}
        </div>
    );
}

/**
 * A dialog over the page. `tall`: always as tall as it may be, so it doesn't move as what's in it
 * changes size. `head`: more in its header, under the title; `footer`: a bar along its bottom.
 */
export function Dialog({
    title,
    onClose,
    children,
    wide,
    tall,
    head,
    footer,
    back,
    bar,
    actions,
}: {
    title: React.ReactNode;
    onClose: () => void;
    children: React.ReactNode;
    wide?: boolean;
    tall?: boolean;
    head?: React.ReactNode;
    footer?: React.ReactNode;
    /** A ‹ Back button before the title (it closes the dialog), saying where it goes back to. */
    back?: string;
    /** A bar under the header, ruled off from what scrolls under it (settings for what is shown). */
    bar?: React.ReactNode;
    /** Buttons in the header, left of ✕ (Group Details: the previous and next group). */
    actions?: React.ReactNode;
}) {
    const ref = React.useRef<HTMLDialogElement>(null);
    React.useEffect(() => {
        ref.current?.showModal();
    }, []);
    return (
        <dialog ref={ref} className={`dialog${wide ? " wide" : ""}${tall ? " tall" : ""}`} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current?.close()}>
            <header>
                {back && (
                    <button className="back-button" onClick={() => ref.current?.close()} title={back}>
                        ‹ Back
                    </button>
                )}
                <div className="dialog-head">
                    <h2>{title}</h2>
                    {head}
                </div>
                {actions && <div className="dialog-actions">{actions}</div>}
                <button className="close" onClick={() => ref.current?.close()} aria-label="Close">
                    ✕
                </button>
            </header>
            {bar && <div className="dialog-bar">{bar}</div>}
            <div className="dialog-body">
                <InDialog.Provider value={true}>{children}</InDialog.Provider>
            </div>
            {footer && <footer className="dialog-footer">{footer}</footer>}
        </dialog>
    );
}

/**
 * A group's name, as it is shown everywhere on the page: a tag. (In plain text — a placeholder, a
 * tooltip, an undo label — it is in quotes: “All four”.)
 */
export function GroupName({ title }: { title: string }) {
    return (
        <span className="group-name" title={`The group “${title}”`}>
            {title}
        </span>
    );
}

/** What the reviewer writes: text (with math), and for an answer or group a grade or group it should have instead. */
export interface Draft {
    text: string;
    proposed_grade?: { rubric_items: ItemRef[]; adjustment?: number };
    proposed_group?: string;
}

export function Composer(props: {
    placeholder: string;
    items?: ItemInfo[];
    /** The grade it has now (to start a proposed grade from). */
    current?: ResolvedGrade | null;
    groups?: string[];
    currentGroup?: string | null;
    pinned?: boolean;
    /** Start with the grade picker open. */
    proposeFirst?: boolean;
    onSubmit: (d: Draft) => void;
    onCancel: () => void;
}) {
    const [text, setText] = React.useState("");
    const [proposing, setProposing] = React.useState(!!props.proposeFirst);
    const [chosen, setChosen] = React.useState<Set<number>>(() => new Set((props.current?.items ?? []).map((i) => i.key)));
    const [adjustment, setAdjustment] = React.useState(props.current?.adjustment ? String(props.current.adjustment) : "");
    const [group, setGroup] = React.useState("");
    const area = React.useRef<HTMLTextAreaElement>(null);
    const box = React.useRef<HTMLDivElement>(null);
    // All of it in view as it opens (it may open above where the reviewer has scrolled to), clear of the scroll glow.
    React.useEffect(() => {
        area.current?.focus({ preventScroll: true });
        box.current?.scrollIntoView({ block: "nearest" });
    }, []);
    // In a dialog that sends feedback to the agent at once, the button says so.
    const inDialog = React.useContext(InDialog);
    const app = React.useContext(Context);
    const sends = inDialog && !!app?.sendsAtOnce;
    const submit = () => {
        const draft: Draft = { text: text.trim() };
        if (proposing && props.items) {
            draft.proposed_grade = {
                rubric_items: props.items.filter((i) => chosen.has(i.key)).map((i) => i.id ?? i.description),
            };
            const adj = parseFloat(adjustment);
            if (Number.isFinite(adj) && adj !== 0) draft.proposed_grade.adjustment = adj;
        }
        if (group) draft.proposed_group = group;
        if (!draft.text && !draft.proposed_grade && !draft.proposed_group) return;
        props.onSubmit(draft);
    };
    return (
        <div className="composer" ref={box}>
            {props.pinned && <p className="hint">Pinned to the place you clicked.</p>}
            <textarea
                ref={area}
                value={text}
                rows={3}
                placeholder={props.placeholder}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        submit();
                    } else if (e.key === "Escape") {
                        e.preventDefault();
                        props.onCancel();
                    }
                }}
            />
            {/\$\$/.test(text) && (
                <div className="preview">
                    <GsMarkdown text={text} />
                </div>
            )}
            {props.items && (
                <label className="check">
                    <input type="checkbox" checked={proposing} onChange={(e) => setProposing(e.target.checked)} /> Suggest a grade
                </label>
            )}
            {proposing && props.items && (
                <div className="propose">
                    {props.items.map((i) => (
                        <label key={i.key} className="check">
                            <input
                                type="checkbox"
                                checked={chosen.has(i.key)}
                                onChange={(e) => {
                                    const next = new Set(chosen);
                                    e.target.checked ? next.add(i.key) : next.delete(i.key);
                                    setChosen(next);
                                }}
                            />
                            <span className="item-points">{signed(i.points)}</span> <GsMarkdown text={i.description} />
                        </label>
                    ))}
                    <label>
                        Adjustment <input type="number" step="0.5" value={adjustment} onChange={(e) => setAdjustment(e.target.value)} />
                    </label>
                </div>
            )}
            {props.groups && props.groups.length > 0 && (
                <label className="group-pick">
                    Belongs in group{" "}
                    <select value={group} onChange={(e) => setGroup(e.target.value)}>
                        <option value="">(as it is)</option>
                        {props.groups
                            .filter((g) => g !== props.currentGroup)
                            .map((g) => (
                                <option key={g} value={g}>
                                    {g}
                                </option>
                            ))}
                        <option value="(a new group)">(a new group)</option>
                    </select>
                </label>
            )}
            <div className="buttons">
                <button className="primary" onClick={submit} title={sends ? "It goes to the agent now (Ctrl+Enter)" : "With the rest, when you send to the agent (Ctrl+Enter)"}>
                    {sends ? "Send to agent" : "Add feedback"}
                </button>
                <button onClick={props.onCancel}>Cancel</button>
            </div>
        </div>
    );
}

/** Feedback items and the AI's replies to them. */
export function Thread(props: {
    items: Feedback[];
    replies: Reply[] | undefined;
    /** The number shown with each pinned item (as on the scan). */
    pinNumber?: (f: Feedback) => number | null;
    describe?: (f: Feedback) => string | null;
    itemName: (ref: ItemRef) => string;
    onChange: (id: string, change: (f: Feedback) => Feedback | null) => void;
}) {
    if (!props.items.length) return null;
    return (
        <ul className="thread">
            {props.items.map((f) => (
                <ThreadItem key={f.id} f={f} {...props} />
            ))}
        </ul>
    );
}

function ThreadItem({ f, replies, pinNumber, describe, itemName, onChange }: { f: Feedback } & Omit<React.ComponentProps<typeof Thread>, "items">) {
    const [replying, setReplying] = React.useState(false);
    // In a dialog that sends feedback to the agent at once, the button says so.
    const inDialog = React.useContext(InDialog);
    const app = React.useContext(Context);
    const sends = inDialog && !!app?.sendsAtOnce;
    const [text, setText] = React.useState("");
    const mine = repliesTo(f, replies);
    const waiting = awaitingReply(f, replies);
    const messages = [
        { from: "you", created: f.created, text: f.text, n: 1 },
        ...f.followups.map((u, k) => ({
            from: "you",
            created: u.created,
            text: u.text,
            n: k + 2,
        })),
    ];
    // Interleave: each reply after the reviewer's message it answers.
    const shown: React.ReactNode[] = [];
    messages.forEach((m) => {
        shown.push(
            <div key={`m${m.n}`} className="message you">
                <span className="who">You{m.n === 1 && f.revision ? ` · rev. ${f.revision}` : ""}</span>
                {m.text ? <GsMarkdown text={m.text} /> : null}
                {m.n === 1 && f.proposed_grade && (
                    <div className="proposal">
                        Suggested grade: {f.proposed_grade.rubric_items.map(itemName).join(", ") || "no items"}
                        {f.proposed_grade.adjustment ? `, adjustment ${signed(f.proposed_grade.adjustment)}` : ""}
                    </div>
                )}
                {m.n === 1 && f.proposed_group && <div className="proposal">Belongs in group: {f.proposed_group === "(a new group)" ? "(a new group)" : <GroupName title={f.proposed_group} />}</div>}
            </div>,
        );
        // A reply goes after the message it saw; one that says it saw more than there is, after the last.
        mine.filter((r) => Math.min(Math.max(1, Math.floor(Number(r.seen)) || 1), messages.length) === m.n).forEach((r, k) =>
            shown.push(
                <div key={`r${m.n}-${k}`} className={`message ai ${r.status}`}>
                    <span className="who">
                        AI · {r.status === "done" ? "done" : r.status === "declined" ? "declined" : "asks"}
                        {r.revision ? ` · rev. ${r.revision}` : ""}
                    </span>
                    <GsMarkdown text={r.text} />
                </div>,
            ),
        );
    });
    const pin = pinNumber?.(f) ?? null;
    const about = describe?.(f) ?? null;
    return (
        <li className={`feedback ${f.status}${waiting ? " waiting" : ""}`}>
            <div className="feedback-head">
                {pin !== null && <span className="pin-number">{pin}</span>}
                {about && <span className="about">{about}</span>}
                <span className="state">{f.status === "resolved" ? "resolved" : waiting ? "waiting for the AI" : mine.length ? "the AI replied" : ""}</span>
                <span className="when muted">{when(f.created)}</span>
            </div>
            {shown}
            {replying ? (
                <div className="composer small">
                    <textarea
                        autoFocus
                        rows={2}
                        value={text}
                        placeholder="Reply to the AI…"
                        onChange={(e) => setText(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && text.trim()) {
                                onChange(f.id, (x) => ({
                                    ...x,
                                    status: "open",
                                    followups: [...x.followups, { created: new Date().toISOString(), text: text.trim() }],
                                }));
                                setReplying(false);
                                setText("");
                            } else if (e.key === "Escape") {
                                e.preventDefault();
                                setReplying(false);
                            }
                        }}
                    />
                    <div className="buttons">
                        <button
                            className="primary"
                            disabled={!text.trim()}
                            onClick={() => {
                                onChange(f.id, (x) => ({
                                    ...x,
                                    status: "open",
                                    followups: [...x.followups, { created: new Date().toISOString(), text: text.trim() }],
                                }));
                                setReplying(false);
                                setText("");
                            }}
                        >
                            {sends ? "Send to agent" : "Reply"}
                        </button>
                        <button onClick={() => setReplying(false)}>Cancel</button>
                    </div>
                </div>
            ) : (
                <div className="feedback-actions">
                    {f.status === "open" ? (
                        <button onClick={() => onChange(f.id, (x) => ({ ...x, status: "resolved" }))}>Resolve</button>
                    ) : (
                        <button onClick={() => onChange(f.id, (x) => ({ ...x, status: "open" }))}>Reopen</button>
                    )}
                    <button onClick={() => setReplying(true)}>Reply</button>
                    {!mine.length && (
                        <button className="quiet" onClick={() => onChange(f.id, () => null)}>
                            Delete
                        </button>
                    )}
                </div>
            )}
        </li>
    );
}

/** An answer's annotations in words, each with a button to comment on it. */
export function AnnotationList({
    annotations,
    item,
    onComment,
    commenting = null,
}: {
    annotations: Annotation[];
    item: (key: number) => { number: number; description: string } | null;
    onComment: (index: number) => void;
    commenting?: number | null;
}) {
    if (!annotations.length) return null;
    return (
        <ol className="annotations">
            {annotations.map((a, k) => {
                const linked = a.item !== null ? item(a.item) : null;
                return (
                    <li key={k} className={`annotation ${a.kind}`}>
                        <span className="kind" title={ANNOTATION_LABELS[a.kind]}>
                            {a.kind}
                        </span>
                        {linked && <span className="linked">{linked.number}.</span>}
                        <span className="annotation-text">{a.text ? <GsMarkdown text={a.text} /> : linked ? <GsMarkdown text={linked.description} /> : null}</span>
                        <button className="quiet small" onClick={() => onComment(k)} disabled={commenting === k} title="Comment on this annotation">
                            ✎︎
                        </button>
                    </li>
                );
            })}
        </ol>
    );
}

/**
 * The question as printed: its regions cut from the blank exam attached to the PDF (template.pdf),
 * if it has one; else the AI's typed version (`prompt`), if any.
 */
export function QuestionPrompt({ number, typed, template }: { number: string; typed: string | undefined; template: Template | null }) {
    const rects = template?.regions.get(number) ?? [];
    if (template && rects.length) {
        return (
            <section className="framed printed" aria-label={`Question ${number} as printed`}>
                <span className="framed-label">Question {number} as printed</span>
                {rects.map((r, k) => (
                    <TemplateRegion key={k} template={template} rect={r} />
                ))}
            </section>
        );
    }
    return typed ? (
        <section className="framed printed typed" aria-label={`Question ${number}`}>
            <span className="framed-label">Question {number}, as typed by the AI</span>
            <div className="framed-body">
                <GsMarkdown text={typed} />
            </div>
        </section>
    ) : null;
}

function TemplateRegion({ template, rect }: { template: Template; rect: TemplateRect }) {
    const [crop, setCrop] = React.useState<RegionCrop | null>(null);
    React.useEffect(() => {
        let live = true;
        const pixels = Math.min(1800, Math.round(900 * Math.max(1.5, window.devicePixelRatio || 1)));
        renderCrop(template.pdf, rect.page_number, rect, pixels, true).then(
            (c) => live && setCrop(c),
            () => undefined,
        );
        return () => {
            live = false;
        };
    }, [template, rect]);
    if (!crop) {
        const { width, height } = template.pdf.pageSize;
        const aspect = ((rect.x2 - rect.x1) * width) / ((rect.y2 - rect.y1) * height);
        return (
            <div className="scan-placeholder small shaped" style={{ aspectRatio: aspect }}>
                Drawing the question…
            </div>
        );
    }
    // Just the region (the crop has a margin round it, which may show the questions next to it).
    const x = (rect.x1 / 100) * crop.page.width;
    const y = (rect.y1 / 100) * crop.page.height;
    const w = ((rect.x2 - rect.x1) / 100) * crop.page.width;
    const h = ((rect.y2 - rect.y1) / 100) * crop.page.height;
    return (
        <svg viewBox={`${x} ${y} ${w} ${h}`} role="img" aria-label="The question as printed">
            <image href={crop.url} x={crop.x} y={crop.y} width={crop.width} height={crop.height} preserveAspectRatio="none" />
        </svg>
    );
}
