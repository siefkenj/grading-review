/**
 * How the page talks to the agent without a server.
 *
 * Reading: a page opened from disk may not `fetch` its neighbours (Firefox and Chrome both refuse),
 * but it may load them as scripts. So ai-grading.js is a script that calls
 * `window.receiveAiGrading(...)`, and the page loads it again every few seconds (with a query
 * string, so the browser doesn't serve the copy it has).
 *
 * Writing: Chrome and Edge can be given the review's folder (the File System Access API), and
 * then the feedback is saved into it as it changes. Elsewhere (Firefox, Safari) it is downloaded,
 * as grading-feedback.json, for the person to put beside ai-grading.js or send back. Nothing is
 * kept in the browser: a reload starts afresh.
 *
 * The page may also be served from somewhere else than the review folder (GitHub Pages, say). Then
 * it reads the folder's files from the agent's server named in its address (`?agent=http://localhost:8765`),
 * or from the folder itself once it is given it (Chrome, Edge), or from files opened by hand.
 */
import { FEEDBACK_FILE, GRADING_CALLBACK, GRADING_SCRIPT } from "./formats";
import { idbGet, idbSet } from "./pdf";

declare global {
    interface Window {
        [GRADING_CALLBACK]?: (data: unknown) => void;
    }
}

/** The agent's server the page's address names (`?agent=…`), ending in "/"; "" if none: the review's files are then beside the page. */
export function agentBase(): string {
    const given = new URLSearchParams(location.search).get("agent");
    if (!given) return "";
    try {
        const url = new URL(given);
        if (url.protocol !== "http:" && url.protocol !== "https:") return "";
        return url.href.endsWith("/") ? url.href : `${url.href}/`;
    } catch {
        return "";
    }
}

/** ai-grading.js's data, read as text rather than run: the JSON in its call to receiveAiGrading. */
export function parseGradingScript(text: string): unknown {
    const start = text.indexOf("(", text.indexOf(GRADING_CALLBACK));
    const end = text.lastIndexOf(")");
    if (start < 0 || end <= start) throw new Error(`It doesn't call ${GRADING_CALLBACK}(...).`);
    return JSON.parse(text.slice(start + 1, end));
}

/** `loaded`: when it was last read, or (`waits`: the agent's server says when it changes) last known to be the same. */
export type LoadState = { kind: "waiting" } | { kind: "missing" } | { kind: "broken"; message: string } | { kind: "loaded"; at: number; waits?: boolean };

/**
 * Load ai-grading.js now and every `interval` ms (while the page is visible): beside the page, or from
 * the agent's server (`agentBase`); if it isn't there and the review's folder has been given
 * (`folder()`), from the folder from then on. `onData` is called with its data when that changes;
 * `onState` with whether it could be loaded. Returns a function that stops, and one that loads it now.
 * When the server can't be reached (restarting, say), it is tried again every `interval` ms until it can.
 */
export function watchGradingScript(
    onData: (data: unknown, text: string) => void,
    onState: (s: LoadState) => void,
    folder: () => Folder | null = () => null,
    /** Whether the agent's server can say when ai-grading.js changes (`agent/wait`): read again only then, not every `interval`. */
    waits: () => boolean = () => false,
    interval = 2000,
) {
    let last: string | null = null;
    let stopped = false;
    let fromFolder = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** ai-grading.js's stamp as the agent's server last gave it. */
    let stamp: string | null = null;
    const waiting = new AbortController();
    let loaded = false;
    const setState = (s: LoadState) => {
        loaded = s.kind === "loaded";
        onState(s);
    };
    const take = (received: unknown) => {
        // Compared without the PDF it may carry (megabytes, the same from one revision to the next): its size and ends stand for it.
        const text = JSON.stringify(received, (key, value) => (key === "data" && typeof value === "string" && value.length > 4096 ? `${value.length}:${value.slice(0, 64)}:${value.slice(-64)}` : value));
        if (text !== last) {
            last = text;
            onData(received, text);
        }
        setState({ kind: "loaded", at: Date.now(), waits: waits() && !fromFolder });
    };
    const loadFromFolder = async (f: Folder) => {
        const file = await readFolderFile(f, GRADING_SCRIPT);
        if (!file) {
            setState({ kind: "missing" });
            return;
        }
        try {
            take(parseGradingScript(await file.text()));
        } catch (e) {
            setState({ kind: "broken", message: e instanceof Error ? e.message : String(e) });
        }
    };
    const load = async (): Promise<void> => {
        const f = folder();
        if (fromFolder && f) return loadFromFolder(f);
        const found = await loadScript();
        if (!found && f) {
            fromFolder = true;
            return loadFromFolder(f);
        }
    };
    /** Whether ai-grading.js was there (it may still be broken). */
    const loadScript = () =>
        new Promise<boolean>((resolve) => {
            let received: unknown = undefined;
            let called = false;
            window[GRADING_CALLBACK] = (data: unknown) => {
                received = data;
                called = true;
            };
            let error: string | null = null;
            const onError = (e: ErrorEvent) => {
                if (e.filename?.includes(GRADING_SCRIPT)) {
                    error = `${e.message} (line ${e.lineno})`;
                }
            };
            window.addEventListener("error", onError);
            const script = document.createElement("script");
            script.src = `${agentBase()}${GRADING_SCRIPT}?t=${Date.now()}`;
            script.onload = () => {
                script.remove();
                window.removeEventListener("error", onError);
                if (called) {
                    take(received);
                } else {
                    // Loaded but didn't call back: a syntax error, say.
                    setState({ kind: "broken", message: error ?? `${GRADING_SCRIPT} didn't call ${GRADING_CALLBACK}(...).` });
                }
                resolve(true);
            };
            script.onerror = () => {
                script.remove();
                window.removeEventListener("error", onError);
                setState({ kind: "missing" });
                resolve(false);
            };
            document.head.append(script);
        });
    const tick = async () => {
        if (stopped) return;
        if (document.visibilityState === "visible") {
            if (waits() && !fromFolder) {
                // The server answers once ai-grading.js is other than `stamp` (at once the first time), or after a while with it the same.
                const now = await waitForChange(stamp, waiting.signal);
                if (stopped) return;
                if (now !== null) {
                    if (now !== stamp) await load();
                    else if (loaded) setState({ kind: "loaded", at: Date.now(), waits: true });
                    stamp = now;
                    timer = setTimeout(tick, 0);
                    return;
                }
                stamp = null;
            }
            await load();
        }
        timer = setTimeout(tick, interval);
    };
    tick();
    return {
        stop: () => {
            stopped = true;
            clearTimeout(timer);
            waiting.abort();
        },
        now: load,
    };
}

// ------------------------------------------------------------------------------ saving

export function download(name: string, text: string, type = "application/json") {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = Object.assign(document.createElement("a"), { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function copyText(text: string) {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        const area = Object.assign(document.createElement("textarea"), { value: text });
        document.body.append(area);
        area.select();
        const ok = document.execCommand("copy");
        area.remove();
        return ok;
    }
}

// ------------------------------------------------------------------- the review's folder

/** The File System Access API's directory handle (Chrome, Edge). */
type DirectoryHandle = FileSystemDirectoryHandle & {
    queryPermission(o: { mode: "readwrite" }): Promise<PermissionState>;
    requestPermission(o: { mode: "readwrite" }): Promise<PermissionState>;
};

export const canUseFolders = () => typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";

export interface Folder {
    handle: DirectoryHandle;
    name: string;
}

const folderKey = (review: string) => `folder:${review}`;

/** The key the folder chosen last is kept by too: for a page served elsewhere, to find it before it knows the review. */
export const LAST_FOLDER = "last";

/** Ask for the review's folder; it must hold ai-grading.js. */
export async function pickFolder(review: string): Promise<Folder> {
    const picker = (window as unknown as { showDirectoryPicker(o: object): Promise<DirectoryHandle> }).showDirectoryPicker;
    const handle = await picker({ id: "grading-review", mode: "readwrite" });
    try {
        await handle.getFileHandle(GRADING_SCRIPT);
    } catch {
        throw new Error(`The folder "${handle.name}" has no ${GRADING_SCRIPT}: choose the folder this page (review.html) is in.`);
    }
    await idbSet(folderKey(review), handle).catch(() => undefined);
    await idbSet(folderKey(LAST_FOLDER), handle).catch(() => undefined);
    return { handle, name: handle.name };
}

/** The folder chosen on an earlier visit, and whether the browser still lets the page use it ("prompt": a click is needed). */
export async function keptFolder(review: string): Promise<{ folder: Folder; permission: PermissionState } | null> {
    if (!canUseFolders()) return null;
    const handle = await idbGet<DirectoryHandle>(folderKey(review)).catch(() => undefined);
    if (!handle) return null;
    const permission = await handle.queryPermission({ mode: "readwrite" }).catch(() => "denied" as PermissionState);
    return { folder: { handle, name: handle.name }, permission };
}

/** Ask again for permission to use a kept folder (must be called from a click). */
export const allowFolder = (folder: Folder) => folder.handle.requestPermission({ mode: "readwrite" });

export async function readFolderFile(folder: Folder, name: string): Promise<File | null> {
    try {
        return await (await folder.handle.getFileHandle(name)).getFile();
    } catch {
        return null;
    }
}

export async function writeFolderFile(folder: Folder, name: string, text: string) {
    const file = await folder.handle.getFileHandle(name, { create: true });
    const writable = await file.createWritable();
    await writable.write(text);
    await writable.close();
}

export const writeFeedback = (folder: Folder, text: string) => writeFolderFile(folder, FEEDBACK_FILE, text);

// ------------------------------------------------------------------- the agent's server

/**
 * The agent's server, if the page is served by one: an HTTP server the agent runs in the review
 * folder (or the dev server), which answers `GET agent/hello` with `{"agent": <its name>}` and takes
 * the feedback by `POST agent/feedback`. Feedback then goes straight to the agent, with no file for
 * the reviewer to save.
 */
export interface AgentServer {
    name: string;
    /** It answers `agent/wait`. */
    waits: boolean;
}

/** ai-grading.js's stamp, once it is other than `since` (or after the server's wait, the same); `null` if the server can't say. */
async function waitForChange(since: string | null, signal: AbortSignal): Promise<string | null> {
    try {
        const response = await fetch(`${agentBase()}agent/wait${since === null ? "" : `?since=${encodeURIComponent(since)}`}`, { cache: "no-store", signal });
        if (!response.ok) return null;
        const data = await response.json();
        return data && typeof data.stamp === "string" ? data.stamp : null;
    } catch {
        return null;
    }
}

export async function findAgentServer(): Promise<AgentServer | null> {
    if (!agentBase() && !location.protocol.startsWith("http")) return null;
    try {
        const response = await fetch(`${agentBase()}agent/hello`, { cache: "no-store" });
        if (!response.ok) return null;
        const data = await response.json();
        return data && typeof data === "object" && typeof data.agent === "string" ? { name: data.agent, waits: data.wait === true } : null;
    } catch {
        return null;
    }
}

/** Feedback not yet sent, kept in the browser for review `review` until it is sent, so a reload doesn't lose it. */
const unsentKey = (review: string) => `grading-review:unsent:${review}`;
export function keepUnsent(review: string, text: string | null) {
    try {
        if (text === null) localStorage.removeItem(unsentKey(review));
        else localStorage.setItem(unsentKey(review), text);
    } catch {
        // Storage full or refused: the feedback is kept only as long as the page is open.
    }
}
export function keptUnsent(review: string): string | null {
    try {
        return localStorage.getItem(unsentKey(review));
    } catch {
        return null;
    }
}

/** Send to the agent's server as the page goes away (a reload, or closing it): the browser sends it even then. */
export function sendToAgentServerOnLeaving(text: string) {
    // To another site (the agent's, from a page served elsewhere), a beacon may only be plain text.
    return navigator.sendBeacon?.(`${agentBase()}agent/feedback`, new Blob([text], { type: agentBase() ? "text/plain" : "application/json" })) ?? false;
}

export async function sendToAgentServer(text: string) {
    const response = await fetch(`${agentBase()}agent/feedback`, { method: "POST", headers: { "Content-Type": "application/json" }, body: text });
    if (!response.ok) {
        throw new Error(`the agent's server answered ${response.status} ${response.statusText}`.trim());
    }
}

/** The folder this page was opened from, if it was opened from disk (to say where to save files). */
export function pageFolder(): string | null {
    if (location.protocol !== "file:") return null;
    const path = decodeURIComponent(location.pathname);
    const folder = path.slice(0, path.lastIndexOf("/") + 1);
    // Windows: file:///C:/… → C:/…
    return /^\/[A-Za-z]:\//.test(folder) ? folder.slice(1) : folder;
}
