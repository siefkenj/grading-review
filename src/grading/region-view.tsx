/**
 * An answer's region drawn with its annotations as the grading site shows them. Borrowed from
 * the canvas-quiz-stats userscript's "Upload external grading" preview
 * (userscript/src/external/ExternalTool.tsx: CommentMark, RegionView), without the grading site's
 * existing annotations, and drawing an image of only the region (with its margin) rather than
 * the whole page; with more drawn on top (`children`) and between the image and the annotations
 * (`beneath`), and clicks reported (`onPick`); its annotations also drawn by themselves (`AnnotationMarks`:
 * on the whole page).
 */
import React from "react";
import { GsMarkdown } from "./markdown";
import type { Annotation } from "./offline-format";

/** A region: a rectangle in percent of its page, from the page's top left. */
export interface RegionRect {
    x1: number;
    x2: number;
    y1: number;
    y2: number;
}

/** An image of part of a page (`x`, `y`, `width`, `height` in page units). */
export interface RegionImage {
    url: string;
    x: number;
    y: number;
    width: number;
    height: number;
}

/**
 * Which of a layer's items to draw (`only` one of them, or all `except` one), and who is told when the
 * pointer comes onto one of them (its index) or leaves it (null): the item pointed at is drawn again on
 * top of everything, so what is under it doesn't hide it.
 */
export interface Layering {
    only?: number;
    except?: number;
    onHover?: (k: number | null) => void;
}

/** The item drawn on top: an extracted text's piece, or an annotation. */
export type Front = { layer: "text" | "annotation"; k: number } | null;

/** Where a fraction of the region is, in page units (`px`, `py`), and the size comments are drawn at (`fs`). */
export interface RegionGeometry {
    px: (fx: number) => number;
    py: (fy: number) => number;
    fs: number;
}

/** The margin drawn round a region `width` by `height` (in page units): annotations may lie a little outside it. */
export const regionMargin = (width: number, height: number) => Math.max(width, height) * 0.05;

/** The part of a page `page` drawn for region `rect`: the region and its margin, in page units. */
export function regionBounds(rect: RegionRect, page: { width: number; height: number }) {
    const left = (rect.x1 / 100) * page.width;
    const top = (rect.y1 / 100) * page.height;
    const width = ((rect.x2 - rect.x1) / 100) * page.width;
    const height = ((rect.y2 - rect.y1) / 100) * page.height;
    const m = regionMargin(width, height);
    return { left, top, width, height, m };
}

/**
 * A comment on a page, as the grading site draws it: a dot at its point, a short line, and its
 * box (its linked rubric items' numbers and descriptions, then its text). In page units (`fs`: the
 * font size).
 */
export function CommentMark({ x, y, fs, linked, text }: { x: number; y: number; fs: number; linked: { number: number; description: string }[]; text: string | null }) {
    const dot = fs * 0.4;
    const colors = {
        dot: "#f5c451",
        dotEdge: "#fff",
        line: "#9ca3af",
        fill: "#fbf1c4",
        edge: "#d9b443",
        text: "#374151",
        key: "#1f4e5f",
    };
    return (
        <>
            <circle cx={x} cy={y} r={dot} fill={colors.dot} stroke={colors.dotEdge} strokeWidth={dot * 0.4} />
            <line x1={x + dot} y1={y} x2={x + dot + fs * 0.8} y2={y} stroke={colors.line} strokeWidth={fs * 0.08} />
            {(linked.length > 0 || text) && (
                <foreignObject x={x + dot + fs * 0.8} y={y - fs * 0.9} width={fs * 24} height={fs * 8} style={{ overflow: "visible" }}>
                    <div
                        className="gs-annotation-box"
                        style={{
                            display: "inline-block",
                            maxWidth: `${fs * 22}px`,
                            background: colors.fill,
                            border: `${fs * 0.08}px solid ${colors.edge}`,
                            borderRadius: `${fs * 0.15}px`,
                            padding: `${fs * 0.25}px ${fs * 0.45}px`,
                            font: `${fs}px/1.3 sans-serif`,
                            color: colors.text,
                        }}
                    >
                        {/* As the grading site's: each linked item's number and description on a line, then the text. */}
                        {linked.map((item) => (
                            <span key={item.number} className="gs-linked">
                                <span
                                    style={{
                                        flex: "none",
                                        background: colors.key,
                                        color: "#fff",
                                        fontWeight: 700,
                                        padding: `0 ${fs * 0.3}px`,
                                        marginRight: `${fs * 0.3}px`,
                                    }}
                                >
                                    {item.number}
                                </span>
                                <GsMarkdown text={item.description} />
                            </span>
                        ))}
                        {text && <GsMarkdown text={text} />}
                    </div>
                </foreignObject>
            )}
        </>
    );
}

/** What each kind of annotation is, in words. */
export const ANNOTATION_LABELS: Record<Annotation["kind"], string> = {
    achieved: "Shows where this rubric item is earned:",
    missing: "Shows where this rubric item is missed:",
    error: "Points out an error:",
    note: "Note:",
};

/**
 * An answer's region (`rect`, on a page `page.width` by `page.height`) with a little of its margin
 * around it (`image`: the picture of that part of the page), its annotations drawn as the grading site
 * shows them: a comment is a yellow dot with its text in a yellow box beside it (a rubric
 * item's number and description, if it is linked to one); a box is a translucent rectangle.
 */
export function RegionView(props: {
    rect: RegionRect;
    page: { width: number; height: number };
    image: RegionImage | null;
    annotations: Annotation[];
    /** A rubric item's number (as the grading site numbers them, from 1) and description. */
    item: (id: number) => { number: number; description: string } | null;
    /** What it shows, in words (its alt text). */
    label: string;
    children?: (g: RegionGeometry) => React.ReactNode;
    /** Drawn over the image, under the annotations (its items are brought to the top as pointed at, as the annotations are). */
    beneath?: (g: RegionGeometry, layering: Layering) => React.ReactNode;
    /** Told where the region is clicked, as fractions of it from its top left. */
    onPick?: (fx: number, fy: number) => void;
    className?: string;
}) {
    const { rect, page } = props;
    const { left, top, width, height, m } = regionBounds(rect, page);
    const px = (fx: number) => left + fx * width;
    const py = (fy: number) => top + fy * height;
    // The grading site's comments are about 12px on a page shown 740px wide.
    const fs = page.width / 62;
    const svgRef = React.useRef<SVGSVGElement>(null);
    // What the pointer is on, drawn again on top.
    const [front, setFront] = React.useState<Front>(null);
    const hover = (layer: "text" | "annotation") => (k: number | null) => setFront(k === null ? null : { layer, k });
    const pick = props.onPick
        ? (e: React.MouseEvent<SVGSVGElement>) => {
              const ctm = svgRef.current?.getScreenCTM();
              if (!ctm) {
                  return;
              }
              const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(ctm.inverse());
              const round = (v: number) => Math.round(v * 1000) / 1000;
              props.onPick!(round((p.x - left) / width), round((p.y - top) / height));
          }
        : undefined;
    return (
        <svg
            ref={svgRef}
            className={`region-view${props.className ? ` ${props.className}` : ""}`}
            viewBox={`${left - m} ${top - m} ${width + 2 * m} ${height + 2 * m}`}
            role="img"
            aria-label={props.label}
            onClick={pick}
            onMouseLeave={() => setFront(null)}
        >
            <title>{props.label}</title>
            {props.image && <image href={props.image.url} x={props.image.x} y={props.image.y} width={props.image.width} height={props.image.height} preserveAspectRatio="none" />}
            {/* The answer's region in the outline: where the annotations' places are measured from. */}
            <rect x={left} y={top} width={width} height={height} fill="none" stroke="#6b7280" strokeWidth={fs * 0.05} strokeDasharray={`${fs * 0.25} ${fs * 0.25}`} />
            {props.beneath?.({ px, py, fs }, { except: front?.layer === "text" ? front.k : undefined, onHover: hover("text") })}
            <AnnotationMarks annotations={props.annotations} item={props.item} px={px} py={py} fs={fs} except={front?.layer === "annotation" ? front.k : undefined} onHover={hover("annotation")} />
            {props.children?.({ px, py, fs })}
            {front?.layer === "text" && props.beneath?.({ px, py, fs }, { only: front.k, onHover: hover("text") })}
            {front?.layer === "annotation" && <AnnotationMarks annotations={props.annotations} item={props.item} px={px} py={py} fs={fs} only={front.k} onHover={hover("annotation")} />}
        </svg>
    );
}

/** An answer's annotations, drawn as the grading site draws them, where `px`, `py` put the region's fractions. */
export function AnnotationMarks({
    annotations,
    item,
    px,
    py,
    fs,
    only,
    except,
    onHover,
}: {
    annotations: Annotation[];
    item: (id: number) => { number: number; description: string } | null;
} & RegionGeometry &
    Layering) {
    return (
        <>
            {annotations.map((a, k) => {
                if ((only !== undefined && k !== only) || k === except) return null;
                const linked = a.item !== null && (a.kind === "achieved" || a.kind === "error") ? item(a.item) : null;
                const text = a.kind === "missing" ? (a.text ?? `Missing: ${item(a.item!)?.description ?? ""}`) : a.text;
                const [x, y] = a.box ? [px(a.box[2]), py(a.box[1])] : [px(a.at![0]), py(a.at![1])];
                const comment = linked || text;
                return (
                    <g key={k} className="annotation-mark" onMouseEnter={() => onHover?.(k)} onMouseLeave={() => onHover?.(null)}>
                        <title>{`${ANNOTATION_LABELS[a.kind]} ${linked ? `${linked.number}. ${linked.description}` : ""}${linked && text ? " — " : ""}${text ?? ""}${a.box ? " (boxed)" : ""}`}</title>
                        {a.box && (
                            <rect x={px(a.box[0])} y={py(a.box[1])} width={px(a.box[2]) - px(a.box[0])} height={py(a.box[3]) - py(a.box[1])} fill="rgba(120, 144, 160, 0.35)" stroke="#6b8090" strokeWidth={fs * 0.08} />
                        )}
                        {comment && <CommentMark x={x} y={y} fs={fs} linked={linked ? [linked] : []} text={text ?? null} />}
                    </g>
                );
            })}
        </>
    );
}
