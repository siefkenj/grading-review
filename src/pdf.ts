/**
 * The blinded PDF: opened with pdf.js (its "legacy" build, which brings what older browsers lack;
 * its worker built into the page, started from a blob, since
 * a page opened from disk can't load one from a file), and kept in the browser (IndexedDB) so that
 * it is opened only once. Answers are drawn by rendering only their region (and its margin) of
 * their page, a few at a time.
 */
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import workerSource from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?raw";
import type { RegionRect } from "./grading/region-view";
import { regionBounds } from "./grading/region-view";

/** pdf.js's worker as a classic script (see above). */
const workerUrl = () => URL.createObjectURL(new Blob([workerSource.replace(/export\s*\{[^}]*\}\s*;?\s*$/, "").replaceAll("import.meta.url", "self.location.href")], { type: "text/javascript" }));
let worker: Worker | null = null;
function startWorker() {
    if (!worker) {
        worker = new Worker(workerUrl());
        pdfjs.GlobalWorkerOptions.workerPort = worker;
    }
}

export interface OpenPdf {
    /** This opening of it: crops are kept by it, so a newer copy with the same name isn't shown the old one's. */
    id: number;
    name: string;
    doc: pdfjs.PDFDocumentProxy;
    pages: number;
    /** Its first page's size (PDF units): a scan's pages are all the same size, so regions can be given their shape before they are drawn. */
    pageSize: { width: number; height: number };
    /** Its own worker (and that worker's script), if it has one: stopped when it is let go. */
    own?: { worker: Worker; url: string };
}

let opened = 0;

/** Let go of a PDF no longer shown: its document, and its crops' images. */
export function closePdf(pdf: OpenPdf) {
    for (const [key, entry] of crops) {
        if (key.startsWith(`${pdf.id}|`)) {
            crops.delete(key);
            entry.crop.then((c) => URL.revokeObjectURL(c.url), () => undefined);
        }
    }
    void pdf.doc.destroy().finally(() => {
        if (pdf.own) {
            pdf.own.worker.terminate();
            URL.revokeObjectURL(pdf.own.url);
        }
    });
}

/** Open a PDF. `ownWorker`: in a worker of its own, so that it isn't queued behind the other PDF's rendering. */
export async function openPdf(name: string, bytes: ArrayBuffer, ownWorker = false): Promise<OpenPdf> {
    startWorker();
    // (pdf.js declares `port` as null only, though it takes a Worker.)
    const url = ownWorker ? workerUrl() : null;
    const port = url ? new Worker(url) : null;
    const own = port ? new pdfjs.PDFWorker({ port: port as unknown as null }) : undefined;
    try {
        // pdf.js takes the bytes to its worker: give it a copy, so the caller's stay whole.
        const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes.slice(0)), verbosity: pdfjs.VerbosityLevel.ERRORS, ...(own ? { worker: own } : {}) }).promise;
        const first = (await doc.getPage(1)).getViewport({ scale: 1 });
        return { id: ++opened, name, doc, pages: doc.numPages, pageSize: { width: first.width, height: first.height }, ...(port && url ? { own: { worker: port, url } } : {}) };
    } catch (e) {
        port?.terminate();
        if (url) URL.revokeObjectURL(url);
        throw e;
    }
}

/** A page's size in PDF units (as shown: its rotation applied). */
export async function pageSize(pdf: OpenPdf, pageNumber: number) {
    const page = await pdf.doc.getPage(pageNumber);
    const { width, height } = page.getViewport({ scale: 1 });
    return { width, height };
}

/**
 * Run tasks at most `limit` at a time; a `first` task goes to the front of the queue, and a task
 * waiting can be moved there (`promote`, by the `key` it was queued with).
 */
function limiter(limit: number) {
    let running = 0;
    const queue: { key?: string; go: () => void }[] = [];
    const run = async <T>(task: () => Promise<T>, first = false, key?: string): Promise<T> => {
        // A place: free, or handed on by a task that finished (so none slips in between).
        if (running >= limit) {
            await new Promise<void>((go) => (first ? queue.unshift({ key, go }) : queue.push({ key, go })));
        } else {
            running++;
        }
        try {
            return await task();
        } finally {
            const next = queue.shift();
            if (next) next.go();
            else running--;
        }
    };
    const promote = (key: string) => {
        const k = queue.findIndex((w) => w.key === key);
        if (k > 0) queue.unshift(...queue.splice(k, 1));
    };
    return Object.assign(run, { promote });
}
const limit = limiter(2);
/** Crops asked for, by what they are: rendered, or waiting their turn (`started` false). */
const crops = new Map<string, { crop: Promise<RegionCrop>; started: boolean }>();

export interface RegionCrop {
    url: string;
    /** Where the image is on its page, and the page's size, in PDF units. */
    x: number;
    y: number;
    width: number;
    height: number;
    page: { width: number; height: number };
}

/**
 * Region `rect` of page `pageNumber` with its margin, rendered `pixels` wide (or the whole page,
 * if `rect` is null). Kept, so that the same crop is rendered once. `urgent`: ahead of those
 * queued (the question as printed, at the top of the view; the answers of a dialog over the page).
 */
export function renderCrop(pdf: OpenPdf, pageNumber: number, rect: RegionRect | null, pixels: number, urgent = false): Promise<RegionCrop> {
    const key = `${pdf.id}|${pageNumber}|${rect ? [rect.x1, rect.x2, rect.y1, rect.y2].join(",") : "page"}|${pixels}`;
    const known = crops.get(key);
    if (known) {
        // Asked for again, urgently, while still waiting its turn: it goes to the front (rendered once).
        if (urgent && !known.started) limit.promote(key);
        return known.crop;
    }
    {
        const entry = { crop: null as unknown as Promise<RegionCrop>, started: false };
        const render = async () => {
            entry.started = true;
            const page = await pdf.doc.getPage(pageNumber);
            const base = page.getViewport({ scale: 1 });
            const size = { width: base.width, height: base.height };
            let x = 0;
            let y = 0;
            let width = size.width;
            let height = size.height;
            if (rect) {
                const b = regionBounds(rect, size);
                x = Math.max(0, b.left - b.m);
                y = Math.max(0, b.top - b.m);
                width = Math.min(size.width, b.left + b.width + b.m) - x;
                height = Math.min(size.height, b.top + b.height + b.m) - y;
            }
            const scale = pixels / width;
            const viewport = page.getViewport({ scale, offsetX: -x * scale, offsetY: -y * scale });
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(width * scale));
            canvas.height = Math.max(1, Math.round(height * scale));
            const context = canvas.getContext("2d")!;
            await page.render({ canvas, canvasContext: context, viewport }).promise;
            const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not draw the page."))), "image/jpeg", 0.88));
            canvas.width = canvas.height = 0;
            return { url: URL.createObjectURL(blob), x, y, width, height, page: size };
        };
        entry.crop = limit(render, urgent, key);
        entry.crop.catch(() => crops.get(key) === entry && crops.delete(key));
        crops.set(key, entry);
        return entry.crop;
    }
}

// ------------------------------------------------------------------- kept in the browser

const DB = "grading-review";
const STORE = "files";

function database(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB, 1);
        request.onupgradeneeded = () => request.result.createObjectStore(STORE);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
    });
}

export async function idbGet<T>(key: string): Promise<T | undefined> {
    const db = await database();
    return new Promise((resolve, reject) => {
        const request = db.transaction(STORE).objectStore(STORE).get(key);
        request.onsuccess = () => resolve(request.result as T | undefined);
        request.onerror = () => reject(request.error);
    });
}

export async function idbSet(key: string, value: unknown): Promise<void> {
    const db = await database();
    return new Promise((resolve, reject) => {
        const t = db.transaction(STORE, "readwrite");
        t.objectStore(STORE).put(value, key);
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
    });
}

/** The PDF named `name` kept from an earlier visit (as a Blob), if any. */
export const keptPdf = (name: string) => idbGet<Blob>(`pdf:${name}`).catch(() => undefined);
/** Keep the PDF named `name` for later visits (only the last one opened is kept); whether it is kept. */
export async function keepPdf(name: string, bytes: ArrayBuffer): Promise<boolean> {
    try {
        if ((await keptPdf(name))?.size === bytes.byteLength) return true;
        const previous = await idbGet<string>("pdf-name");
        if (previous && previous !== name) {
            await idbSet(`pdf:${previous}`, undefined);
        }
        await idbSet(`pdf:${name}`, new Blob([bytes], { type: "application/pdf" }));
        await idbSet("pdf-name", name);
        return true;
    } catch {
        // Not kept: it is asked for again next time.
        return false;
    }
}

// ------------------------------------------------------------------- the blank exam

/** The files attached to a PDF, by name. */
export async function attachments(pdf: OpenPdf): Promise<Map<string, Uint8Array>> {
    const found = (await pdf.doc.getAttachments().catch(() => null)) as Record<string, { filename: string; content: Uint8Array }> | null;
    return new Map(Object.values(found ?? {}).map((a) => [a.filename, a.content]));
}

/** A question's region on the blank exam: a rectangle in percent of page `page_number` (from 1). */
export type TemplateRect = RegionRect & { page_number: number };

/**
 * The blank exam (template.pdf, which the canvas-quiz-stats userscript attaches to a blinded PDF
 * beside the outline, *-outline.json), with each question's regions on it from the outline: the
 * printed question, without any student's writing.
 */
export interface Template {
    pdf: OpenPdf;
    /** By question number, as the grading site numbers them ("3", "5.1"). */
    regions: Map<string, TemplateRect[]>;
}

/** The blank exam attached to `pdf`, if it has one (and the outline that places the questions on it). */
export async function templateOf(pdf: OpenPdf): Promise<Template | null> {
    const files = await attachments(pdf);
    const blank = files.get("template.pdf");
    const outline = [...files].find(([name]) => name.endsWith("-outline.json"))?.[1];
    if (!blank || !outline) return null;
    type Q = { crop_rect_list?: TemplateRect[]; children?: Q[] | null };
    let questions: Q[] = [];
    try {
        questions = JSON.parse(new TextDecoder().decode(outline))?.outline?.question_data ?? [];
    } catch {
        return null;
    }
    // Numbered as the grading site numbers them: 1, 2, …, and a question's parts 2.1, 2.2, ….
    const regions = new Map<string, TemplateRect[]>();
    const walk = (list: Q[], prefix: string) =>
        list.forEach((q, k) => {
            const number = `${prefix}${k + 1}`;
            if (q.crop_rect_list?.length) regions.set(number, q.crop_rect_list);
            walk(q.children ?? [], `${number}.`);
        });
    walk(questions, "");
    try {
        return { pdf: await openPdf(`template:${pdf.name}`, blank.slice().buffer, true), regions };
    } catch {
        return null;
    }
}
