/**
 * A glow along the top or bottom edge of whatever scrolls (the sidebar, the main pane, a dialog's
 * body, Group Details' answers…) while there is more to scroll that way.
 *
 * Drawn over the scroller rather than in it, so its content (cards with backgrounds of their own)
 * can't hide it: a glow is an element of its own, fixed on the page, or inside the open dialog for
 * a scroller in one (a modal dialog is drawn over everything else). Kept in place as things scroll,
 * resize, or change.
 */

/** What scrolls. */
const SCROLLERS = ".side, main, .dialog-body, pre.instructions, .group-details-top, .group-members";
/** How far from an end still counts as at it (rounding). */
const SLACK = 2;

interface Glows {
    top: HTMLDivElement;
    bottom: HTMLDivElement;
}

const glows = new Map<HTMLElement, Glows>();

function glow(edge: "top" | "bottom"): HTMLDivElement {
    const el = document.createElement("div");
    el.className = `scroll-glow glow-${edge}`;
    el.setAttribute("aria-hidden", "true");
    return el;
}

/** Whether it scrolls, up and down. */
function scrolls(el: HTMLElement): boolean {
    const y = getComputedStyle(el).overflowY;
    return (y === "auto" || y === "scroll") && el.scrollHeight > el.clientHeight + SLACK;
}

/** Where a glow is put: in the open dialog the scroller is in (drawn over the rest), else on the page. */
function layerOf(el: HTMLElement): HTMLElement {
    return el.closest<HTMLElement>("dialog[open]") ?? document.body;
}

/** The part of `el` that can be seen: within the scrollers it is in. */
function visibleRect(el: HTMLElement): { left: number; top: number; right: number; bottom: number } {
    const r = el.getBoundingClientRect();
    const v = { left: r.left + el.clientLeft, top: r.top + el.clientTop, right: r.left + el.clientLeft + el.clientWidth, bottom: r.top + el.clientTop + el.clientHeight };
    for (let up = el.parentElement?.closest<HTMLElement>(SCROLLERS); up; up = up.parentElement?.closest<HTMLElement>(SCROLLERS)) {
        const u = up.getBoundingClientRect();
        v.left = Math.max(v.left, u.left);
        v.top = Math.max(v.top, u.top);
        v.right = Math.min(v.right, u.right);
        v.bottom = Math.min(v.bottom, u.bottom);
    }
    return v;
}

function place(el: HTMLElement) {
    let g = glows.get(el);
    const layer = layerOf(el);
    if (!scrolls(el)) {
        if (g) {
            g.top.remove();
            g.bottom.remove();
            glows.delete(el);
        }
        return;
    }
    if (!g) {
        g = { top: glow("top"), bottom: glow("bottom") };
        glows.set(el, g);
    }
    for (const e of [g.top, g.bottom]) if (e.parentElement !== layer) layer.appendChild(e);
    const v = visibleRect(el);
    // In a dialog, placed from its corner (it is the glows' containing block); on the page, from the window's.
    const inDialog = layer !== document.body;
    const origin = inDialog ? layer.getBoundingClientRect() : { left: 0, top: 0 };
    const dx = inDialog ? layer.scrollLeft - layer.clientLeft - origin.left : 0;
    const dy = inDialog ? layer.scrollTop - layer.clientTop - origin.top : 0;
    const show = v.bottom - v.top > 40 && v.right > v.left;
    const above = show && el.scrollTop > SLACK;
    const below = show && el.scrollTop + el.clientHeight < el.scrollHeight - SLACK;
    for (const [e, on, y] of [
        [g.top, above, v.top],
        [g.bottom, below, v.bottom],
    ] as const) {
        e.style.position = inDialog ? "absolute" : "fixed";
        e.style.left = `${v.left + dx}px`;
        e.style.width = `${Math.max(0, v.right - v.left)}px`;
        e.style.top = `${y + dy}px`;
        e.classList.toggle("on", on);
    }
}

let queued = false;
/** Every scroller's glows, in place (once a frame at most). */
function update() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
        queued = false;
        for (const [el, g] of glows) {
            if (!el.isConnected) {
                g.top.remove();
                g.bottom.remove();
                glows.delete(el);
            }
        }
        document.querySelectorAll<HTMLElement>(SCROLLERS).forEach((el) => {
            place(el);
            resized.observe(el);
        });
    });
}

const resized = new ResizeObserver(update);

/** Starts keeping the glows. */
export function startScrollGlow() {
    document.addEventListener("scroll", update, { capture: true, passive: true });
    window.addEventListener("resize", update);
    // Content comes and goes (answers drawn, dialogs opened), changing what there is to scroll.
    // (Not the glows' own changes: placing them would set it off again.)
    new MutationObserver((records) => records.some((r) => !(r.target instanceof Element && r.target.classList.contains("scroll-glow"))) && update()).observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["open", "class", "style"],
    });
    update();
}
