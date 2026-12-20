/**
 * The grading review page: shows ai-grading.js (reloading it as the agent rewrites it), lets the
 * reviewer approve answers and write feedback, and saves that as grading-feedback.json.
 */
import React from "react";
import { GsMarkdown } from "./grading/markdown";
import type { ItemRef } from "./grading/offline-format";
import {
    AnnotationList,
    Composer,
    Confidence,
    Dialog,
    GradeView,
    PageView,
    type PageMarks,
    FileActions,
    PartBoundary,
    plural,
    QuestionPrompt,
    RubricTable,
    ScanRegion,
    signed,
    Thread,
    TranscriptionView,
    GroupName,
    type PinMark,
    WhatChanged,
} from "./components";
import { awaitingReply, emptyFeedback, MODE_NAMES, type Stage, FEEDBACK_FILE, GRADING_SCRIPT, parseFeedback, repliesTo, type Feedback, type FeedbackFile, type FeedbackTarget, type ReviewAnswer } from "./formats";
import {
    agentBase,
    allowFolder,
    canUseFolders,
    copyText,
    download,
    findAgentServer,
    keptFolder,
    keptUnsent,
    keepUnsent,
    LAST_FOLDER,
    pageFolder,
    parseGradingScript,
    pickFolder,
    readFolderFile,
    sendToAgentServer,
    sendToAgentServerOnLeaving,
    watchGradingScript,
    writeFeedback,
    type AgentServer,
    type Folder,
    type LoadState,
} from "./files";
import { allProblems, buildModel, exportGrading, placedPieces, type AnswerModel, type GroupModel, type Model, type Problem, type QuestionModel } from "./model";
import { closePdf, keepPdf, keptPdf, openPdf, templateOf, type OpenPdf, type Template } from "./pdf";
import { Context, type Ctx, type Status } from "./context";
import { useUndoable, type How } from "./undo";
import { GroupDetails, RubricStageView } from "./RubricStage";
import { AsksDialog, QuestionsSummary, waitingForYou, type AskKind } from "./Asks";
import { SpotCheckDialog, SpotCheckPanel } from "./SpotCheck";
import { answerChanges, changeLines, type AnswerSnapshot } from "./changes";
import { rubricFile, sameText } from "./rubric-model";

const instructionsText = () => document.getElementById("ai-instructions")?.textContent?.trim() ?? "";
const newId = () => `f-${Math.random().toString(36).slice(2, 8)}`;
const now = () => new Date().toISOString();

type Filter = "all" | "review" | "doubtful" | "feedback" | "changed";
const FILTERS: { id: Filter; label: string; title: string }[] = [
    { id: "all", label: "All", title: "Every answer" },
    {
        id: "review",
        label: "To review",
        title: "Not approved, or changed since approved",
    },
    {
        id: "doubtful",
        label: "Low confidence",
        title: "The AI is less than 80% sure of something",
    },
    {
        id: "feedback",
        label: "With feedback",
        title: "Answers you've commented on",
    },
    {
        id: "changed",
        label: "Changed",
        title: "Changed since you marked changes seen",
    },
];

export function App() {
    const [model, setModel] = React.useState<Model | null>(null);
    const [modelError, setModelError] = React.useState<string | null>(null);
    const [load, setLoad] = React.useState<LoadState>({ kind: "waiting" });
    const [news, setNews] = React.useState<string | null>(null);
    // The reviewer's feedback, every change to it undoable (undoing leaves alone when it was sent).
    const undoable = useUndoable<FeedbackFile>(emptyFeedback, (current, restored) => ({ ...restored, saved: current.saved }));
    const feedback = undoable.state;
    /** A note at the bottom after a change that lost something, or after Undo / Redo, with the way back. */
    const [undoNote, setUndoNote] = React.useState<{
        text: string;
        action: "Undo" | "Redo";
    } | null>(null);
    const noteTimer = React.useRef<ReturnType<typeof setTimeout>>();
    const showUndoNote = (text: string, action: "Undo" | "Redo") => {
        setUndoNote({ text, action });
        clearTimeout(noteTimer.current);
        noteTimer.current = setTimeout(() => setUndoNote(null), 6000);
    };
    /** Record a change to the feedback; `announce`: say so, with Undo (for a change that loses something). It goes to the agent by itself, when the page can reach it. */
    const changeFeedbackState = (update: (f: FeedbackFile) => FeedbackFile, how: How, announce = false) => {
        undoable.change(update, how);
        if (announce) showUndoNote(how.label, "Undo");
        sendLater(how.key !== undefined);
    };
    const [savedText, setSavedText] = React.useState<string | null>(null);
    const [saveError, setSaveError] = React.useState<string | null>(null);
    /** A message in a bar under the header (in place of the browser's dialogs), with buttons that act and dismiss it. */
    const [notice, setNotice] = React.useState<{
        kind: "info" | "warn" | "bad";
        text: string;
        actions?: { label: string; run: () => void }[];
    } | null>(null);
    const [folder, setFolder] = React.useState<{
        folder: Folder;
        permission: PermissionState;
    } | null>(null);
    const [pdf, setPdf] = React.useState<OpenPdf | null>(null);
    const [template, setTemplate] = React.useState<Template | null>(null);
    const [pdfError, setPdfError] = React.useState<string | null>(null);
    /** The PDF kept in the browser, for the feedback to say so (the agent may then leave it out of ai-grading.js). */
    const [pdfKept, setPdfKept] = React.useState<{ file: string; bytes: number } | null>(null);
    // Where the reviewer is, kept in the address (#/q/2/marking/5817160), so a reload comes back to it.
    const start = React.useMemo(readLocation, []);
    const [question, setQuestion] = React.useState<string | null>(start.question);
    /** The part shown of each question (its rubric or its marking), as the reviewer chose it. */
    const [views, setViews] = React.useState<Record<string, Stage>>(start.question && start.view ? { [start.question]: start.view } : {});
    /** The answer at the top of the view (its submission), as the reviewer scrolls. */
    const [anchor, setAnchor] = React.useState<number | null>(start.submission);
    /** A part of the rubric view the address names ("group-all-four"), as a link inside the page went to it. */
    const [section, setSection] = React.useState<string | null>(start.section);
    /** The next change of the address is a new history entry (a link followed), not a correction of this one. */
    const pushNext = React.useRef(false);
    const mainRef = React.useRef<HTMLElement>(null);
    const [filter, setFilter] = React.useState<Filter>("all");
    const [dialog, setDialog] = React.useState<null | "instructions" | "export" | "rubric" | "help" | "send">(null);
    /** The agent's server, if the page is served by one: feedback goes straight to it. */
    const [agent, setAgent] = React.useState<AgentServer | null>(null);
    const agentRef = React.useRef(agent);
    agentRef.current = agent;
    // Looked for when the page opens; and, while not found, every few seconds when the address names it (?agent=…): it may start later, or be restarting.
    React.useEffect(() => {
        if (agent) return;
        let stopped = false;
        const look = () => findAgentServer().then((a) => !stopped && a && setAgent(a));
        void look();
        const timer = agentBase() ? setInterval(look, 5000) : undefined;
        return () => {
            stopped = true;
            clearInterval(timer);
        };
    }, [agent]);
    /** How the feedback was last sent, for a moment after. */
    const [sent, setSent] = React.useState<string | null>(null);
    /** When the agent last wrote a new revision while the page was open (not the one it opened with). */
    const [revisionAt, setRevisionAt] = React.useState(0);
    const shownRevision = model?.data.revision;
    const firstRevision = React.useRef<number | undefined>(undefined);
    React.useEffect(() => {
        if (shownRevision === undefined) return;
        if (firstRevision.current === undefined) firstRevision.current = shownRevision;
        else setRevisionAt(Date.now());
    }, [shownRevision]);
    const [page, setPage] = React.useState<{
        page: number;
        rect: { x1: number; x2: number; y1: number; y2: number } | null;
    } | null>(null);
    const [focused, setFocused] = React.useState<string | null>(null);
    const [composing, setComposing] = React.useState<string | null>(null);
    const [baseline, setBaseline] = React.useState<Record<string, { fingerprint: string; snapshot: AnswerSnapshot }> | null>(null);
    const revision = React.useRef(0);

    const review = model ? `${model.data.assignment?.assignment_id ?? model.data.grading.assignment?.assignment_id ?? "?"}:${model.data.pdf.file}` : null;

    // ai-grading.js, as the agent writes it: beside the page, from the agent's server, or from the review's folder once given it.
    const receive = (data: unknown) => {
        try {
            const m = buildModel(data);
            setModel(m);
            setModelError(null);
            if (revision.current && m.data.revision !== revision.current) {
                setNews(`Revision ${m.data.revision} loaded${m.data.summary ? `: ${m.data.summary}` : "."}`);
            }
            revision.current = m.data.revision;
        } catch (e) {
            setModelError(e instanceof Error ? e.message : String(e));
        }
    };
    const folderRef = React.useRef(folder);
    folderRef.current = folder;
    const watcher = React.useRef<ReturnType<typeof watchGradingScript> | null>(null);
    React.useEffect(() => {
        const w = watchGradingScript(
            receive,
            setLoad,
            () => (folderRef.current?.permission === "granted" ? folderRef.current.folder : null),
            () => !!agentRef.current?.waits,
        );
        watcher.current = w;
        return w.stop;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    // Served from elsewhere (GitHub Pages, say): the folder given last time, to read the review from (a click may be needed to use it again).
    React.useEffect(() => {
        if (location.protocol.startsWith("http") && !agentBase()) keptFolder(LAST_FOLDER).then((k) => k && setFolder((f) => f ?? k));
    }, []);
    /** The review's folder, given from the waiting page: the page then reads ai-grading.js (and the PDF) from it. */
    const openReviewFolder = async () => {
        try {
            const f = folder && folder.permission !== "granted" ? { ...folder, permission: await allowFolder(folder.folder) } : { folder: await pickFolder(LAST_FOLDER), permission: "granted" as PermissionState };
            setFolder(f);
            folderRef.current = f;
            setModelError(null);
            void watcher.current?.now();
        } catch (e) {
            if (!(e instanceof DOMException && e.name === "AbortError")) setModelError(e instanceof Error ? e.message : String(e));
        }
    };
    /** ai-grading.js opened by hand (where folders can't be given: Firefox, Safari): read once. */
    const openGradingFile = async (file: File) => {
        try {
            receive(parseGradingScript(await file.text()));
        } catch (e) {
            setModelError(`${file.name}: ${e instanceof Error ? e.message : String(e)}`);
        }
    };

    React.useEffect(() => {
        if (review) keptFolder(review).then((k) => k && setFolder(k));
    }, [review]);
    // Feedback not yet sent when the page was last left (a reload, say): back, still to send.
    const unsentFor = React.useRef<string | null>(null);
    React.useEffect(() => {
        if (!review || unsentFor.current === review) return;
        unsentFor.current = review;
        const text = keptUnsent(review);
        if (!text) return;
        try {
            const kept = parseFeedback(text);
            undoable.replace(() => kept);
        } catch {
            keepUnsent(review, null);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [review]);

    // "Changed by the AI": against the grading as it was when the page was loaded (or changes were last marked seen).
    React.useEffect(() => {
        if (!model || baseline) return;
        setBaseline(Object.fromEntries(model.questions.flatMap((q) => q.answers.map((a) => [a.key, { fingerprint: a.fingerprint, snapshot: a.snapshot }]))));
    }, [model, baseline]);
    const changed = React.useMemo(() => {
        const out = new Set<string>();
        if (model && baseline) for (const q of model.questions) for (const a of q.answers) if (baseline[a.key]?.fingerprint !== a.fingerprint) out.add(a.key);
        return out;
    }, [model, baseline]);
    const markSeen = () => {
        if (!model) return;
        setBaseline(Object.fromEntries(model.questions.flatMap((q) => q.answers.map((a) => [a.key, { fingerprint: a.fingerprint, snapshot: a.snapshot }]))));
    };

    // The PDF: beside the page if it is served (npm run dev, or any web server), else kept from an earlier visit, or read from the folder.
    React.useEffect(() => {
        if (!model || pdf?.name === model.data.pdf.file) return;
        const name = model.data.pdf.file;
        const embedded = model.data.pdf.data;
        (async () => {
            // In ai-grading.js itself: nothing else to find.
            if (typeof embedded === "string" && embedded.length) {
                const response = await fetch(`data:application/pdf;base64,${embedded}`).catch(() => null);
                if (response?.ok) {
                    await loadPdf(name, await response.arrayBuffer(), true);
                    return;
                }
            }
            // Kept from before (the agent leaves it out of ai-grading.js once the feedback says the page has it).
            const kept = await keptPdf(name);
            if (kept) {
                await loadPdf(name, await kept.arrayBuffer(), "kept");
                return;
            }
            if (agentBase() || location.protocol.startsWith("http")) {
                const response = await fetch(`${agentBase()}${encodeURIComponent(name)}`).catch(() => null);
                if (response?.ok) {
                    await loadPdf(name, await response.arrayBuffer(), true);
                    return;
                }
            }
            if (folder?.permission === "granted") {
                const file = await readFolderFile(folder.folder, name);
                if (file) await loadPdf(name, await file.arrayBuffer(), true);
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [model?.data.pdf.file, !!model?.data.pdf.data, folder]);
    const latestPdf = React.useRef<OpenPdf | null>(null);
    /** `keep`: keep it in the browser for later visits (`"kept"`: it is already). */
    async function loadPdf(name: string, bytes: ArrayBuffer, keep: boolean | "kept") {
        try {
            const opened = await openPdf(name, bytes);
            const expected = model?.data.pdf.pages;
            setPdfError(expected && expected !== opened.pages ? `This PDF has ${opened.pages} pages, but ${GRADING_SCRIPT} says ${expected}: is it the right one?` : null);
            setPdf((old) => {
                if (old && old !== opened) closePdf(old);
                return opened;
            });
            // The blank exam attached to it: the one before it let go; one that comes after its PDF was replaced, dropped.
            latestPdf.current = opened;
            const replace = (t: Template | null) => {
                if (latestPdf.current !== opened) {
                    if (t) closePdf(t.pdf);
                    return;
                }
                setTemplate((old) => {
                    if (old && old !== t) closePdf(old.pdf);
                    return t;
                });
            };
            templateOf(opened).then(replace, () => replace(null));
            const size = bytes.byteLength;
            if (keep === "kept" || (keep && (await keepPdf(name, bytes)))) setPdfKept({ file: name, bytes: size });
        } catch (e) {
            setPdfError(`Could not open the PDF: ${e instanceof Error ? e.message : String(e)}`);
        }
    }
    const openPdfFile = async (file: File) => {
        const name = model?.data.pdf.file ?? file.name;
        await loadPdf(name, await file.arrayBuffer(), true);
        if (file.name !== name) {
            setNotice({
                kind: "warn",
                text: `${GRADING_SCRIPT} names the PDF “${name}”, but the one opened is “${file.name}”: is it the right one?`,
            });
        }
    };

    // The feedback file as it would be saved now.
    const feedbackText = React.useMemo(() => {
        if (!model) return null;
        const file: FeedbackFile = {
            ...feedback,
            assignment: model.data.assignment ?? feedback.assignment,
            pdf: model.data.pdf.file,
            reviewer: localStorage.getItem("grading-review:reviewer") || undefined,
            seen_revision: Math.max(feedback.seen_revision, model.data.revision),
            problems: allProblems(model),
            ...(pdfKept && pdfKept.file === model.data.pdf.file ? { pdf_kept: pdfKept } : {}),
            saved: "",
        };
        return JSON.stringify(file, null, 2);
    }, [feedback, model, pdfKept]);
    // Changes the agent hasn't had: the reviewer's own (approvals, rubrics, reviewed, comments) since the last send, or (before any) any at all.
    const mineText = JSON.stringify([feedback.approvals, feedback.rubrics, feedback.reviewed, feedback.feedback]);
    const hasFeedback = feedback.approvals.length + feedback.feedback.length + feedback.rubrics.length + feedback.reviewed.length > 0;
    const unsaved = feedbackText !== null && (savedText === null ? hasFeedback : mineText !== savedText);
    // Kept in the browser while unsent; let go once sent (or saved as a file).
    React.useEffect(() => {
        if (review && unsentFor.current === review) keepUnsent(review, unsaved ? JSON.stringify(feedback) : null);
    }, [review, unsaved, feedback]);
    const stamped = () => {
        const data = JSON.parse(feedbackText!);
        data.saved = now();
        return JSON.stringify(data, null, 2) + "\n";
    };
    const markSent = () => {
        setSavedText(mineText);
        undoable.replace((f) => ({ ...f, saved: now() }));
    };
    const flashSent = (how: string) => {
        setSent(how);
        setTimeout(() => setSent((x) => (x === how ? null : x)), 4000);
    };

    /**
     * Send the feedback to the agent, the best way there is: to the agent's server, if the page is
     * served by one; else into the review's folder, if it is connected (Chrome, Edge); else the
     * reviewer saves it as a file (a dialog says where, with a download button). `auto`: sent by
     * itself after a change: only straight to the agent or the folder, and only what it hasn't had.
     */
    const send = async (into: Folder | null = folder?.permission === "granted" ? folder.folder : null, auto = false) => {
        if (!feedbackText || (auto && !unsaved)) return;
        // Looked for again if not found when the page opened (the server started later, or was restarting).
        const server = agent ?? (auto ? null : await findAgentServer());
        if (server && !agent) setAgent(server);
        if (server) {
            try {
                // Once more after a moment, if the server was restarting.
                await sendToAgentServer(stamped()).catch(() => new Promise((r) => setTimeout(r, 1000)).then(() => sendToAgentServer(stamped())));
                markSent();
                flashSent(`✓ Sent to ${server.name}`);
                setNotice(null);
                return;
            } catch (e) {
                setNotice({
                    kind: "bad",
                    text: `Could not reach the agent's server (${e instanceof Error ? e.message : String(e)}): save the feedback as a file instead.`,
                });
            }
        } else if (into) {
            try {
                await writeFeedback(into, stamped());
                markSent();
                flashSent(`✓ Sent: saved in “${into.name}”`);
                setNotice(null);
                return;
            } catch (e) {
                setNotice({
                    kind: "bad",
                    text: `Could not save into the folder (${e instanceof Error ? e.message : String(e)}): save the feedback as a file instead.`,
                });
            }
        }
        // Sent by itself and it failed: the notice says so; Send to agent offers the file.
        if (!auto) setDialog("send");
    };
    /**
     * Every change to the feedback goes to the agent by itself, all of it, when the page can reach it
     * directly (its server, or the review's folder): a moment after the change, or after a pause in
     * typing (a rubric edit). One send at a time; a change made during one is sent after it. Without
     * either way, the feedback waits for Send to agent.
     */
    const sendsAtOnce = !!agent || folder?.permission === "granted";
    const sendTimer = React.useRef<ReturnType<typeof setTimeout>>();
    const sending = React.useRef(false);
    const [sendQueued, setSendQueued] = React.useState(false);
    // The send of the latest render: the timer runs after the change is in.
    const sendNow = React.useRef(send);
    sendNow.current = send;
    const sendLater = (typing = false) => {
        if (!sendsAtOnce) return;
        clearTimeout(sendTimer.current);
        setSendQueued(true);
        sendTimer.current = setTimeout(
            async () => {
                if (sending.current) return sendLater();
                sending.current = true;
                try {
                    await sendNow.current(undefined, true);
                } finally {
                    sending.current = false;
                    setSendQueued(false);
                }
            },
            typing ? 2500 : 800,
        );
    };
    React.useEffect(() => () => clearTimeout(sendTimer.current), []);
    // Leaving the page: feedback the agent hasn't had goes to its server, if it has one (it is also kept for when the page is opened again).
    const leaving = React.useRef({ unsaved, agent, stamped });
    leaving.current = { unsaved, agent, stamped };
    React.useEffect(() => {
        const onHide = () => {
            const { unsaved, agent, stamped } = leaving.current;
            if (unsaved && agent) sendToAgentServerOnLeaving(stamped());
        };
        window.addEventListener("pagehide", onHide);
        return () => window.removeEventListener("pagehide", onHide);
    }, []);

    const connectFolder = async (): Promise<{
        folder: Folder;
        newer: boolean;
    } | null> => {
        if (!review) return null;
        let newer = false;
        try {
            let f = folder;
            if (f && f.permission !== "granted") {
                const p = await allowFolder(f.folder);
                f = { ...f, permission: p };
            } else {
                f = { folder: await pickFolder(review), permission: "granted" };
            }
            setFolder(f);
            if (f.permission === "granted") {
                // Feedback saved there that is newer than the browser's: use it.
                const file = await readFolderFile(f.folder, FEEDBACK_FILE);
                if (file) {
                    const there = parseFeedback(await file.text());
                    if (there.saved > feedback.saved && (there.feedback.length || there.approvals.length || there.rubrics.length || there.reviewed.length)) {
                        newer = true;
                        setNotice({
                            kind: "info",
                            text: `${FEEDBACK_FILE} in “${f.folder.name}” was saved ${new Date(there.saved).toLocaleString()}, after this browser's copy (${plural(there.feedback.length, "comment")}, ${plural(there.approvals.length, "approval")}).`,
                            actions: [
                                {
                                    label: "Load it",
                                    run: () =>
                                        changeFeedbackState(
                                            () => there,
                                            {
                                                label: `Load ${FEEDBACK_FILE} from “${f.folder.name}”`,
                                            },
                                            true,
                                        ),
                                },
                                { label: "Keep this browser's", run: () => undefined },
                            ],
                        });
                    }
                }
            }
            setSaveError(null);
            return f.permission === "granted" ? { folder: f.folder, newer } : null;
        } catch (e) {
            if (!(e instanceof DOMException && e.name === "AbortError")) setSaveError(e instanceof Error ? e.message : String(e));
            return null;
        }
    };
    const loadFeedbackFile = async (file: File) => {
        try {
            const f = parseFeedback(await file.text());
            changeFeedbackState(
                () => f,
                {
                    label: `Load ${file.name} (${plural(f.feedback.length, "comment")}, ${plural(f.approvals.length, "approval")})`,
                },
                true,
            );
        } catch (e) {
            setNotice({
                kind: "bad",
                text: `Could not load ${file.name}: ${e instanceof Error ? e.message : String(e)}`,
            });
        }
    };

    // ---------------------------------------------------------------- what the reviewer does

    const status = React.useCallback(
        (a: AnswerModel): Status => {
            const ap = feedback.approvals.find((x) => x.question === a.question && x.submission === a.submission);
            return !ap ? "none" : ap.fingerprint === a.fingerprint ? "approved" : "changed";
        },
        [feedback.approvals],
    );
    const approve = (as: AnswerModel[], on: boolean) => {
        const what = as.length === 1 ? `submission ${as[0].blinded ?? as[0].submission}` : plural(as.length, "answer");
        changeFeedbackState(
            (f) => {
                const keys = new Set(as.map((a) => a.key));
                const rest = f.approvals.filter((x) => !keys.has(`${x.question}/${x.submission}`));
                return {
                    ...f,
                    approvals: on
                        ? [
                              ...rest,
                              ...as.map((a) => ({
                                  question: a.question,
                                  submission: a.submission,
                                  revision: model!.data.revision,
                                  fingerprint: a.fingerprint,
                                  seen: a.snapshot,
                              })),
                          ]
                        : rest,
                };
            },
            {
                label: `${on ? "Approve" : "Withdraw the approval of"} ${what} (question ${as[0]?.question})`,
                at: as[0]
                    ? {
                          question: as[0].question,
                          view: "marking",
                          submission: as.length === 1 ? as[0].submission : undefined,
                      }
                    : undefined,
            },
        );
    };
    const addFeedback: Ctx["addFeedback"] = (target, d) => {
        const item: Feedback = {
            id: newId(),
            created: now(),
            revision: model!.data.revision,
            status: "open",
            ...target,
            text: d.text,
            followups: [],
        };
        if (d.proposed_grade) item.proposed_grade = d.proposed_grade;
        if (d.proposed_group) item.proposed_group = d.proposed_group;
        changeFeedbackState((f) => ({ ...f, feedback: [...f.feedback, item] }), {
            label: `Add a comment${describeTarget(item, blindedOf)}`,
            at: placeOf(item),
        });
        setComposing(null);
    };
    /** An answer's number in the blinded PDF ("Submission N"), else its id on the grading site. */
    const blindedOf = (question: string, submission: number) => model?.answer(`${question}/${submission}`)?.blinded ?? submission;
    const changeFeedback: Ctx["changeFeedback"] = (id, change) => {
        const old = feedback.feedback.find((x) => x.id === id);
        if (!old) return;
        const next = change(old);
        const label = !next
            ? `Delete a comment${describeTarget(old, blindedOf)}`
            : next.status !== old.status
              ? `${next.status === "resolved" ? "Resolve" : "Reopen"} a comment${describeTarget(old, blindedOf)}`
              : next.followups.length > old.followups.length
                ? `Reply to a comment${describeTarget(old, blindedOf)}`
                : `Change a comment${describeTarget(old, blindedOf)}`;
        changeFeedbackState(
            (f) => ({
                ...f,
                feedback: f.feedback.flatMap((x) => (x.id === id ? (next ? [next] : []) : [x])),
            }),
            { label, at: placeOf(old) },
            !next,
        );
    };
    /**
     * Follow a link to a part of the rubric view — a proposed group's details (a dialog) — as a new
     * history entry: Back returns to where the page was scrolled.
     */
    const openedByLink = React.useRef(false);
    const goToSection = (question: string, target: string) => {
        history.replaceState({ ...(history.state ?? {}), scroll: mainRef.current?.scrollTop ?? 0 }, "", location.hash);
        pushNext.current = true;
        openedByLink.current = true;
        setSection(target);
        if (!target.startsWith("group-") && !target.startsWith("asks-") && !target.startsWith("spot-")) document.getElementById(sectionId(question, target))?.scrollIntoView({ block: "start", behavior: "smooth" });
    };
    /** Close a part opened by its address (the group details): back, if a link opened it; else drop it from the address. */
    const closeSection = () => {
        if (openedByLink.current) {
            openedByLink.current = false;
            history.back();
        } else {
            setSection(null);
        }
    };
    /** Undo or redo, then show where the change was. */
    const step = (which: "undo" | "redo") => {
        const done = which === "undo" ? undoable.undo() : undoable.redo();
        if (!done) return;
        sendLater();
        // A dialog over the page closes: the change is shown where it was, on the page.
        if (section) {
            openedByLink.current = false;
            setSection(null);
        }
        const at = done.at as Place | undefined;
        if (at) {
            setQuestion(at.question);
            if (at.view) setViews((v) => ({ ...v, [at.question]: at.view! }));
            setGoing({ question: at.question, submission: at.submission ?? null });
        }
        showUndoNote(`${which === "undo" ? "Undone" : "Redone"}: ${done.label}`, which === "undo" ? "Redo" : "Undo");
    };

    const current = model?.questions.find((q) => q.number === question) ?? model?.questions[0] ?? null;
    /** What a question shows: as chosen, else its rubric while that is to review (or there is no marking), else its marking. */
    const viewOf = (q: QuestionModel): Stage => {
        const chosen = views[q.number];
        if (chosen === "rubric" && q.rubricStage) return "rubric";
        if (chosen === "marking" && q.graded) return "marking";
        if (!q.rubricStage) return "marking";
        if (!q.graded) return "rubric";
        const decision = feedback.rubrics.find((r) => r.question === q.number);
        return decision?.status === "approved" && decision.fingerprint === q.rubricStage.fingerprint ? "marking" : "rubric";
    };
    const currentView = current ? viewOf(current) : null;

    // The address follows the question, its part, and the answer at the top; a new question or part is a new history entry.
    React.useEffect(() => {
        if (!current || !currentView) return;
        const place = `#/q/${encodeURIComponent(current.number)}/${currentView}`;
        const hash = `${place}${section ? `/${encodeURIComponent(section)}` : currentView === "marking" && anchor !== null ? `/${anchor}` : ""}`;
        const push = pushNext.current;
        pushNext.current = false;
        if (hash === location.hash) return;
        if (location.hash.startsWith(place) && !push) history.replaceState(history.state, "", hash);
        else history.pushState(null, "", hash);
    }, [current?.number, currentView, anchor, section]);
    // Back and forward (or an address typed in).
    React.useEffect(() => {
        const go = (e: PopStateEvent) => {
            const at = readLocation();
            if (!at.question) return;
            setQuestion(at.question);
            if (at.view) setViews((v) => ({ ...v, [at.question!]: at.view! }));
            setAnchor(at.submission);
            setSection(at.section);
            if (!at.section) openedByLink.current = false;
            // Back to a place left by a link: where it was scrolled to then.
            const scroll = typeof e.state?.scroll === "number" ? (e.state.scroll as number) : null;
            setGoing({
                question: at.question,
                submission: at.submission,
                section: at.section,
                scroll,
            });
        };
        window.addEventListener("popstate", go);
        return () => window.removeEventListener("popstate", go);
    }, []);
    // To the answer the address names, once its question is shown (and again once the scans above it have their height).
    const [going, setGoing] = React.useState<{
        question: string;
        submission: number | null;
        section?: string | null;
        scroll?: number | null;
    } | null>(
        start.question
            ? {
                  question: start.question,
                  submission: start.submission,
                  section: start.section,
              }
            : null,
    );
    const againTimer = React.useRef<ReturnType<typeof setTimeout>>();
    React.useEffect(() => () => clearTimeout(againTimer.current), []);
    React.useEffect(() => {
        if (!going || !current || current.number !== going.question) return;
        const there = () => {
            const main = mainRef.current;
            if (typeof going.scroll === "number") main?.scrollTo(0, going.scroll);
            else if (going.section?.startsWith("group-") || going.section?.startsWith("asks-") || going.section?.startsWith("spot-"))
                return; // a dialog over the page, which stays where it is
            else if (going.section) document.getElementById(sectionId(going.question, going.section))?.scrollIntoView({ block: "start" });
            else scrollToAnswer(going.question, going.submission, main);
        };
        requestAnimationFrame(there);
        // Again once the scans above have their height (kept apart from this effect, which clearing `going` re-runs).
        clearTimeout(againTimer.current);
        againTimer.current = setTimeout(there, 1200);
        setGoing(null);
    }, [going, current?.number, currentView]);
    // The answer at the top, as the reviewer scrolls.
    const onScroll = React.useMemo(() => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        return () => {
            clearTimeout(timer);
            timer = setTimeout(() => {
                const main = mainRef.current;
                if (!main) return;
                const top = main.getBoundingClientRect().top + 60;
                const first = [...main.querySelectorAll<HTMLElement>("article.answer")].find((a) => a.getBoundingClientRect().bottom > top);
                const submission = first && main.scrollTop > 0 ? Number(first.dataset.submission) : null;
                setAnchor(Number.isFinite(submission) ? submission : null);
            }, 250);
        };
    }, []);

    const visibleAnswers = React.useMemo(() => {
        if (!current) return [];
        const commented = new Set(feedback.feedback.filter((f) => f.question === current.number && f.submission !== undefined).map((f) => `${f.question}/${f.submission}`));
        return current.answers.filter((a) => {
            switch (filter) {
                case "review":
                    return status(a) !== "approved";
                case "doubtful":
                    return a.doubts.length > 0;
                case "feedback":
                    return commented.has(a.key);
                case "changed":
                    return changed.has(a.key);
                default:
                    return true;
            }
        });
    }, [current, filter, feedback.feedback, status, changed]);

    // Keys: j/k next/previous answer, a approve, c comment, s save.
    React.useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const t = e.target as HTMLElement;
            // Undo and redo, but in a text box the reviewer is writing in (a comment), the browser's own.
            if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "z" || e.key.toLowerCase() === "y")) {
                const typing = /^(INPUT|TEXTAREA)$/.test(t.tagName) && !t.closest("[data-app-undo]");
                if (typing) return;
                e.preventDefault();
                step(e.key.toLowerCase() === "y" || e.shiftKey ? "redo" : "undo");
                return;
            }
            if ((e.ctrlKey || e.metaKey) && e.key === "s") {
                e.preventDefault();
                send();
                return;
            }
            if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || document.querySelector("dialog[open]")) return;
            const keys = visibleAnswers.map((a) => a.key);
            const at = focused ? keys.indexOf(focused) : -1;
            const go = (k: number) => {
                const key = keys[Math.max(0, Math.min(keys.length - 1, k))];
                if (!key) return;
                setFocused(key);
                document.getElementById(`answer-${key}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
            };
            if (e.key === "j") go(at + 1);
            else if (e.key === "k") go(at - 1);
            else if (e.key === "a" && focused) {
                const a = model?.answer(focused);
                if (a) approve([a], status(a) !== "approved");
            } else if (e.key === "c" && focused) {
                e.preventDefault();
                setComposing(`answer:${focused}`);
            } else if (e.key === "?") setDialog("help");
            else return;
            e.preventDefault();
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    });

    // ------------------------------------------------------------------------------ the page

    if (!model) {
        return (
            <Waiting
                load={load}
                error={modelError}
                onInstructions={() => setDialog("instructions")}
                dialog={dialog}
                close={() => setDialog(null)}
                folder={folder ? { name: folder.folder.name, granted: folder.permission === "granted" } : null}
                onFolder={openReviewFolder}
                onFile={openGradingFile}
            />
        );
    }
    // Only the questions marked: the others have nothing to approve answer by answer.
    const all = model.questions.filter((q) => q.graded).flatMap((q) => q.answers);
    const approved = all.filter((a) => status(a) === "approved").length;
    const changedSince = all.filter((a) => status(a) === "changed").length;
    const waiting = feedback.feedback.filter((f) => awaitingReply(f, model.data.replies)).length;
    /** Feedback the agent has had (its last message written before the last send), still awaiting its reply: the agent has work to do, and its changes are to come. */
    const sentAt = Date.parse(feedback.saved) || 0;
    const lastMessage = (f: Feedback) => Math.max(Date.parse(f.created) || 0, ...f.followups.map((x) => Date.parse(x.created) || 0));
    const working = feedback.feedback.filter((f) => awaitingReply(f, model.data.replies) && lastMessage(f) <= sentAt).length;
    const toAnswer = feedback.feedback.filter((f) => f.status === "open" && !awaitingReply(f, model.data.replies)).length;
    const ctx: Ctx = {
        sendsAtOnce,
        model,
        feedback,
        pdf,
        template,
        status,
        changed,
        focused,
        setFocused,
        approve,
        addFeedback,
        changeFeedback,
        setRubric: (question, decision, how) =>
            changeFeedbackState(
                (f) => ({
                    ...f,
                    rubrics: [...f.rubrics.filter((r) => r.question !== question), ...(decision ? [decision] : [])],
                }),
                {
                    label: `${how.label} (question ${question})`,
                    at: { question, view: "rubric" },
                    key: how.typing ? `rubric-typing:${question}` : undefined,
                },
                how.announce,
            ),
        showPage: (p, rect) => setPage({ page: p, rect }),
        reviewedState: (key, fp) => {
            const r = feedback.reviewed.find((x) => x.key === key);
            return !r ? "no" : r.fingerprint === fp ? "yes" : "changed";
        },
        reviewedSeen: (key) => feedback.reviewed.find((x) => x.key === key)?.seen,
        changesOf: (a, since) => {
            if (since === "opened") {
                const was = baseline?.[a.key];
                return was ? answerChanges(was.snapshot, a.snapshot) : [];
            }
            const ap = feedback.approvals.find((x) => x.question === a.question && x.submission === a.submission);
            return ap?.seen ? answerChanges(ap.seen, a.snapshot) : null;
        },
        setReviewed: (key, fp, on, label, at, seen) => {
            changeFeedbackState(
                (f) => ({
                    ...f,
                    reviewed: [...f.reviewed.filter((x) => x.key !== key), ...(on ? [{ key, fingerprint: fp, ...(seen ? { seen } : {}) }] : [])],
                }),
                { label, at },
            );
        },
        goToSection,
        composing,
        setComposing,
    };
    const folderOk = folder?.permission === "granted";

    return (
        <Context.Provider value={ctx}>
            <div className="app">
                <header className="top">
                    <div
                        className="title"
                        title={`${GRADING_SCRIPT}: revision ${model.data.revision}${model.data.grader ? `, by ${model.data.grader}` : ""}${model.data.updated ? `, ${new Date(model.data.updated).toLocaleString()}` : ""}`}
                    >
                        <LoadBadge load={load} />
                        <h1>{model.data.assignment?.title || "Grading review"}</h1>
                        <span className="muted">rev. {model.data.revision}</span>
                    </div>
                    <div className="stats">
                        <span title="Answers approved">
                            ✓ {approved}/{all.length}
                        </span>
                        {changedSince > 0 && (
                            <span className="warn" title="Approved, then changed by the AI">
                                ⟳ {changedSince}
                            </span>
                        )}
                        <span title="Feedback waiting for the AI">◷ {waiting}</span>
                        {working > 0 && <AiWorking count={working} since={Math.max(sentAt, revisionAt)} />}
                        {toAnswer > 0 && (
                            <span className="attention" title="Open feedback the AI has replied to: resolve it or reply">
                                ↩ {toAnswer}
                            </span>
                        )}
                    </div>
                    <div className="actions">
                        <span className="undo-buttons">
                            <button
                                className="quiet"
                                disabled={!undoable.nextUndo}
                                onClick={() => step("undo")}
                                title={undoable.nextUndo ? `Undo: ${undoable.nextUndo.label} (Ctrl+Z)` : "Nothing to undo"}
                                aria-label="Undo"
                            >
                                ↶
                            </button>
                            <button
                                className="quiet"
                                disabled={!undoable.nextRedo}
                                onClick={() => step("redo")}
                                title={undoable.nextRedo ? `Redo: ${undoable.nextRedo.label} (Ctrl+Shift+Z)` : "Nothing to redo"}
                                aria-label="Redo"
                            >
                                ↷
                            </button>
                        </span>
                        {sent && <span className="save-state">{sent}</span>}
                        <button
                            className={unsaved && !sendQueued ? "primary" : ""}
                            onClick={() => send()}
                            title={`${unsaved ? "Your feedback has changes the agent hasn't had. " : ""}Ctrl+S. ${agent ? `Each change goes straight to ${agent.name} by itself.` : folderOk ? `Each change is saved as ${FEEDBACK_FILE} in “${folder!.folder.name}” by itself.` : `Saved as ${FEEDBACK_FILE}, for the agent.`}`}
                        >
                            {sendQueued ? "Sending…" : `${unsaved ? "● " : ""}Send to agent`}
                        </button>
                        <button onClick={() => setDialog("export")} title={`The grading, as offline-grading.json, for the canvas-quiz-stats userscript's Upload external grading tool`}>
                            ⤓ Download grading
                        </button>
                        <Menu>
                            {canUseFolders() && !agent && (
                                <button className="menu-item" onClick={() => void connectFolder()} title={`Send to agent then saves ${FEEDBACK_FILE} straight into the review's folder`}>
                                    {folderOk ? `Folder: “${folder!.folder.name}” (change…)` : folder ? "Reconnect the review's folder" : "Connect the review's folder…"}
                                </button>
                            )}
                            <label className="menu-item" title="Open the PDF again (a newer copy of it, say): this browser keeps the one opened last">
                                Open another PDF…
                                <input type="file" accept="application/pdf,.pdf" hidden onChange={(e) => e.target.files?.[0] && openPdfFile(e.target.files[0])} />
                            </label>
                            <label className="menu-item" title={`Load a ${FEEDBACK_FILE} saved earlier or elsewhere`}>
                                Load feedback…
                                <input type="file" accept=".json,application/json" hidden onChange={(e) => e.target.files?.[0] && loadFeedbackFile(e.target.files[0])} />
                            </label>
                            <button className="menu-item" onClick={() => setDialog("rubric")}>
                                Export rubric…
                            </button>
                            <button className="menu-item" onClick={() => setDialog("instructions")}>
                                AI instructions
                            </button>
                            <button className="menu-item" onClick={() => setDialog("help")}>
                                How to review <kbd>?</kbd>
                            </button>
                        </Menu>
                    </div>
                </header>
                {saveError && <div className="banner bad">{saveError}</div>}
                {notice && (
                    <div className={`banner ${notice.kind === "info" ? "news" : notice.kind}`} role="status">
                        <span>{notice.text}</span>
                        {notice.actions?.map((a) => (
                            <button
                                key={a.label}
                                onClick={() => {
                                    a.run();
                                    setNotice(null);
                                }}
                            >
                                {a.label}
                            </button>
                        ))}
                        <button className="quiet" onClick={() => setNotice(null)} aria-label="Dismiss">
                            ✕
                        </button>
                    </div>
                )}
                {undoNote && (
                    <div className="toast undo-note" role="status">
                        <span>{undoNote.text}</span>
                        <button onClick={() => step(undoNote.action === "Undo" ? "undo" : "redo")}>{undoNote.action}</button>
                        <button className="quiet" onClick={() => setUndoNote(null)} aria-label="Dismiss">
                            ✕
                        </button>
                    </div>
                )}
                {news && (
                    <div className="toast" role="status">
                        <GsMarkdown text={news} />
                        <button className="quiet" onClick={() => setNews(null)} aria-label="Dismiss">
                            ✕
                        </button>
                    </div>
                )}
                {load.kind === "broken" && (
                    <div className="banner bad">
                        The newest {GRADING_SCRIPT} doesn't load ({load.message}); showing the last one that did.
                    </div>
                )}
                {modelError && (
                    <div className="banner bad">
                        The newest {GRADING_SCRIPT} can't be shown ({modelError}); showing the last one that could.
                    </div>
                )}
                {!pdf && <PdfPrompt name={model.data.pdf.file} error={pdfError} onFile={openPdfFile} />}
                {pdf && pdfError && <div className="banner warn">{pdfError}</div>}
                <div className="body">
                    <nav className="side">
                        <h2>Questions</h2>
                        <ul>
                            {model.questions.map((q) => {
                                const done = q.answers.filter((a) => status(a) === "approved").length;
                                const open = feedback.feedback.filter((f) => f.question === q.number && f.status === "open").length;
                                const errors = q.problems.filter((p) => p.severity === "error").length;
                                const rubric = feedback.rubrics.find((r) => r.question === q.number);
                                const rubricOk = rubric?.status === "approved" && rubric.fingerprint === q.rubricStage?.fingerprint;
                                return (
                                    <li key={q.number}>
                                        <button
                                            className={q === current ? "current" : ""}
                                            onClick={() => {
                                                setQuestion(q.number);
                                                setAnchor(null);
                                                setSection(null);
                                            }}
                                        >
                                            <span className="q-number">{q.number}</span>
                                            <span className="q-title">{q.title}</span>
                                            <span className="q-meta">
                                                {q.rubricStage && (
                                                    <span className={`stage-tag${rubricOk ? " ok" : ""}`} title={rubricOk ? "Rubric approved" : "Rubric to review"}>
                                                        {rubricOk ? "✓ rubric" : "rubric"}
                                                    </span>
                                                )}
                                                {q.graded && (
                                                    <span title="Answers approved in the marking">
                                                        ✓ {done}/{q.answers.length}
                                                    </span>
                                                )}
                                                {waitingForYou(q, feedback.feedback) > 0 && (
                                                    <span className="ask-count" title="The AI's questions for you not answered, and borderline cases not decided">
                                                        ? {waitingForYou(q, feedback.feedback)}
                                                    </span>
                                                )}
                                                {open > 0 && <span className="dot open" title={`${open} open feedback`} />}
                                                {errors > 0 && <span className="dot bad" title={`${errors} problems the upload would refuse`} />}
                                            </span>
                                            <span
                                                className="q-progress"
                                                title={`${q.rubricStage ? `Rubric: ${rubricOk ? "approved" : "not approved yet"}. ` : ""}Marking: ${q.graded ? `${done} of ${q.answers.length} answers approved` : "none from the AI yet"}.`}
                                            >
                                                {q.rubricStage && (
                                                    <span className="seg rubric">
                                                        <span className="fill" style={{ width: rubricOk ? "100%" : "0%" }} />
                                                    </span>
                                                )}
                                                <span className={`seg marking${q.graded ? "" : " none"}`}>
                                                    <span
                                                        className="fill"
                                                        style={{
                                                            width: q.graded && q.answers.length ? `${(100 * done) / q.answers.length}%` : "0%",
                                                        }}
                                                    />
                                                </span>
                                            </span>
                                        </button>
                                        {q === current && (
                                            <StageSteps
                                                q={q}
                                                view={viewOf(q)}
                                                rubricOk={rubricOk}
                                                approved={done}
                                                onView={(view) => {
                                                    setViews((v) => ({ ...v, [q.number]: view }));
                                                    setAnchor(null);
                                                    setSection(null);
                                                    mainRef.current?.scrollTo(0, 0);
                                                }}
                                            />
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                        <PartBoundary resetKey={model.data.revision} what="The comments on the whole grading">
                            <GeneralFeedback />
                        </PartBoundary>
                        {model.problems.length > 0 && <Problems problems={model.problems} />}
                    </nav>
                    <main ref={mainRef} onScroll={onScroll}>
                        {current && (
                            <PartBoundary resetKey={`${current.number}|${model.data.revision}`} what={`Question ${current.number}`}>
                                <QuestionView
                                    key={current.number}
                                    q={current}
                                    view={viewOf(current)}
                                    visible={new Set(visibleAnswers.map((a) => a.key))}
                                    filterBar={
                                        <div className="filters">
                                            {FILTERS.map((f) => (
                                                <button key={f.id} className={filter === f.id ? "current" : ""} onClick={() => setFilter(f.id)} title={f.title}>
                                                    {f.label}
                                                </button>
                                            ))}
                                            <span className="muted">{plural(visibleAnswers.length, "answer")}</span>
                                            {changed.size > 0 && (
                                                <button className="quiet" onClick={markSeen} title="Stop marking what the AI changed until now">
                                                    Mark {plural(changed.size, "change")} seen
                                                </button>
                                            )}
                                        </div>
                                    }
                                />
                            </PartBoundary>
                        )}
                    </main>
                </div>
                {dialog === "instructions" && <InstructionsDialog onClose={() => setDialog(null)} />}
                {dialog === "export" && (
                    <PartBoundary resetKey={model.data.revision} what="The export">
                        <ExportDialog model={model} status={status} feedback={feedback} onClose={() => setDialog(null)} />
                    </PartBoundary>
                )}
                {dialog === "help" && <HelpDialog onClose={() => setDialog(null)} />}
                {dialog === "send" && (
                    <SendDialog
                        onClose={() => setDialog(null)}
                        file={stamped}
                        onTaken={markSent}
                        onConnect={
                            canUseFolders()
                                ? async () => {
                                      const connected = await connectFolder();
                                      if (!connected) return;
                                      setDialog(null);
                                      // A newer feedback file in the folder: the reviewer chooses first (the bar offers to load it), not overwritten.
                                      if (!connected.newer) await send(connected.folder);
                                  }
                                : null
                        }
                    />
                )}
                {dialog === "rubric" && (
                    <PartBoundary resetKey={model.data.revision} what="The rubric export">
                        <RubricExportDialog model={model} feedback={feedback} onClose={() => setDialog(null)} />
                    </PartBoundary>
                )}
                {page && pdf && <PageView pdf={pdf} page={page.page} rect={page.rect} marks={marksOn(model, page.page, page.rect)} onClose={() => setPage(null)} />}
                <PartBoundary resetKey={`${section}|${model.data.revision}`} what="This dialog">
                    {current && currentView === "rubric" && section?.startsWith("group-") && <GroupDetails q={current} section={section} onGo={setSection} onClose={closeSection} />}
                    {current && currentView && section?.startsWith("spot-") && Number.isFinite(Number(section.slice(5))) && (
                        <SpotCheckDialog q={current} view={currentView} points={Number(section.slice(5))} onGo={setSection} onClose={closeSection} />
                    )}
                    {current && (section === "asks-general" || section === "asks-check" || section === "asks-borderline") && (
                        <AsksDialog key={section} q={current} kind={section.slice("asks-".length) as AskKind} onClose={closeSection} />
                    )}
                </PartBoundary>
            </div>
        </Context.Provider>
    );
}

/** Where a change happened, to go back there on undo: a question, its rubric or marking, and an answer. */
type Place = { question: string; view?: Stage; submission?: number };

/** Where a comment is. */
/**
 * The annotations and extracted text of the answer whose region `rect` (on page `page`) is, to draw
 * on the whole page; null if it is no answer's.
 */
function marksOn(model: Model | null, page: number, rect: { x1: number; x2: number; y1: number; y2: number } | null): PageMarks | null {
    if (!model || !rect) return null;
    const same = (w: ReviewAnswer["where"][number]) => w === rect || (w.pdf_page === page && w.x1 === rect.x1 && w.x2 === rect.x2 && w.y1 === rect.y1 && w.y2 === rect.y2);
    for (const q of model.questions) {
        for (const r of q.review?.answers ?? []) {
            const k = (Array.isArray(r.where) ? r.where : []).findIndex(same);
            if (k < 0) continue;
            const a = q.answers.find((x) => x.submission === r.submission);
            const placed = placedPieces(r)?.pieces ?? [];
            return {
                annotations: (a?.annotations ?? []).filter((n) => n.region === k),
                item: (key) => {
                    const i = q.items.find((x) => x.key === key);
                    return i ? { number: i.number, description: i.description } : null;
                },
                pieces: placed.filter((p) => (p.region ?? 0) === k),
                text: r.transcription?.verbatim?.trim() ? r.transcription.verbatim : null,
            };
        }
    }
    return null;
}

function placeOf(f: Feedback): Place | undefined {
    if (!f.question) return undefined;
    const rubric = f.on === "rubric" || f.on === "rubric-item" || f.on === "borderline" || f.on === "proposed-group";
    return {
        question: f.question,
        view: rubric ? "rubric" : f.on === "question" ? undefined : "marking",
        submission: rubric ? undefined : f.submission,
    };
}

/** What a comment is on, in words (" on submission 7 (question 2)"). */
function describeTarget(f: Pick<Feedback, "on" | "question" | "submission" | "group" | "borderline" | "item">, blinded: (question: string, submission: number) => number | string): string {
    const q = f.question ? ` (question ${f.question})` : "";
    switch (f.on) {
        case "general":
            return " on the whole grading";
        case "question":
            return ` on question ${f.question}`;
        case "rubric":
            return ` on the rubric${q}`;
        case "rubric-item":
            return ` on rubric item “${f.item?.description ?? ""}”${q}`;
        case "borderline":
            return ` on borderline answer ${f.borderline}${q}`;
        case "spot-check":
            return ` on the answers at ${(f as Feedback).points} points${q}`;
        case "ask":
            return ` on the AI's question ${(f as Feedback).ask ?? ""}${q}`;
        case "proposed-group":
        case "group":
            return ` on the group “${f.group}”${q}`;
        default:
            return f.submission !== undefined && f.question ? ` on submission ${blinded(f.question, f.submission)}${q}` : q;
    }
}

/**
 * Where the address says the reviewer is: `#/q/<question>/<rubric|marking>/<place>`, each part
 * optional from the right; the place is an answer (its submission id) in the marking, or a part of
 * the rubric view (a proposed group: `group-<title>`).
 */
function readLocation(): {
    question: string | null;
    view: Stage | null;
    submission: number | null;
    section: string | null;
} {
    // (An address mangled past reading — "%" not followed by a code — is no place.)
    const decode = (part: string) => {
        try {
            return decodeURIComponent(part);
        } catch {
            return "";
        }
    };
    const [q, number, view, place] = location.hash.replace(/^#\/?/, "").split("/").map(decode);
    if (q !== "q" || !number) return { question: null, view: null, submission: null, section: null };
    const s = Number(place);
    const submission = place && Number.isInteger(s) ? s : null;
    return {
        question: number,
        view: view === "rubric" || view === "marking" ? view : null,
        submission,
        section: place && submission === null ? place : null,
    };
}

/** The element id of a part of a question's rubric view (`section`, as the address names it). */
export const sectionId = (question: string, section: string) => `section-${question}-${section}`;

function scrollToAnswer(question: string, submission: number | null, main: HTMLElement | null) {
    if (submission === null) {
        main?.scrollTo(0, 0);
        return;
    }
    document.getElementById(`answer-${question}/${submission}`)?.scrollIntoView({ block: "start" });
}

/** A "⋯" button that opens a list of less used actions; closes when one is chosen or on a click elsewhere. */
function Menu({ children }: { children: React.ReactNode }) {
    const ref = React.useRef<HTMLDetailsElement>(null);
    React.useEffect(() => {
        const close = (e: MouseEvent) => {
            if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false;
        };
        document.addEventListener("click", close);
        return () => document.removeEventListener("click", close);
    }, []);
    return (
        <details ref={ref} className="menu">
            <summary className="button" title="More">
                ⋯
            </summary>
            <div className="menu-list" onClick={(e) => (e.target as HTMLElement).closest("button") && ref.current && (ref.current.open = false)} onChange={() => ref.current && (ref.current.open = false)}>
                {children}
            </div>
        </details>
    );
}

/**
 * The agent has feedback to act on, sent and not yet replied to: its changes are to come. How long
 * since it was sent (or since the agent last changed the grading, if later); after a long while, a
 * hint that it may not be watching.
 */
function AiWorking({ count, since }: { count: number; since: number }) {
    const [, tick] = React.useState(0);
    React.useEffect(() => {
        const t = setInterval(() => tick((n) => n + 1), 10000);
        return () => clearInterval(t);
    }, []);
    const minutes = Math.floor((Date.now() - since) / 60000);
    const quiet = minutes >= 10;
    const ago = minutes < 1 ? "just now" : `${minutes} min`;
    return (
        <span
            className={`ai-working${quiet ? " quiet" : ""}`}
            title={`The AI has ${count} of your feedback to reply to. Its changes appear here as soon as it writes them.${quiet ? ` Nothing from it for ${minutes} minutes: if it isn't working on them, ask it to watch for feedback.` : ""}`}
        >
            {quiet ? <span className="ai-idle">◷</span> : <span className="ai-spinner" aria-hidden="true" />}
            {quiet ? `No update from the AI in ${ago}` : `AI working · ${ago}`}
        </span>
    );
}

function LoadBadge({ load }: { load: LoadState }) {
    const [, tick] = React.useState(0);
    React.useEffect(() => {
        const t = setInterval(() => tick((n) => n + 1), 5000);
        return () => clearInterval(t);
    }, []);
    if (load.kind === "loaded") {
        const ago = Math.round((Date.now() - load.at) / 1000);
        return load.waits ? (
            <span className={`live${ago > 40 ? " stale" : ""}`} title={`${GRADING_SCRIPT} is read as soon as the agent changes it; unchanged ${ago}s ago`} />
        ) : (
            <span className={`live${ago > 15 ? " stale" : ""}`} title={`${GRADING_SCRIPT} is read every 2 seconds; last read ${ago}s ago`} />
        );
    }
    return <span className="live off" title={`${GRADING_SCRIPT} can't be read now`} />;
}

function Waiting({
    load,
    error,
    onInstructions,
    dialog,
    close,
    folder,
    onFolder,
    onFile,
}: {
    load: LoadState;
    error: string | null;
    onInstructions: () => void;
    dialog: string | null;
    close: () => void;
    /** The review's folder, if one was given (and whether the page may still use it). */
    folder: { name: string; granted: boolean } | null;
    onFolder: () => void;
    onFile: (f: File) => void;
}) {
    const agent = agentBase();
    // Served from elsewhere than this computer (GitHub Pages, say), with no agent's server named: the review isn't beside it.
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) || location.hostname.endsWith(".localhost");
    const elsewhere = location.protocol.startsWith("http") && !local && !agent && load.kind === "missing" && !folder?.granted;
    const page = location.origin + location.pathname;
    const [port, setPort] = React.useState("8765");
    const [copied, setCopied] = React.useState(false);
    const forAgent = [
        `Serve my grading review's folder (the one with ${GRADING_SCRIPT} and the PDF) on localhost, for the review page at ${page}.`,
        `Run review-server.py in that folder: its code is in the page's AI instructions, section "Talking to the page directly" (the <script type="text/markdown" id="ai-instructions"> element at the top of ${page}).`,
        `Start it as: python3 review-server.py 8765 127.0.0.1 ${page}`,
        `(any free port in place of 8765), and give me the link it prints.`,
        `If you run in a container (a dev container, say), start it on 0.0.0.0 in place of 127.0.0.1, and tell me to forward its port.`,
    ].join("\n");
    const downloadPage = async () => {
        const response = await fetch(location.pathname, { cache: "no-store" });
        download("review.html", await response.text(), "text/html");
    };
    const connect = () => {
        const n = Number(port);
        if (!Number.isInteger(n) || n < 1 || n > 65535) return;
        // Written plainly (not escaped), to read and to copy.
        const others = new URLSearchParams(location.search);
        others.delete("agent");
        location.assign(`${location.pathname}?${others.size ? `${others}&` : ""}agent=http://localhost:${n}${location.hash}`);
    };
    return (
        <div className="waiting-page">
            <h1>Grading review</h1>
            {error ? (
                <p className="bad">
                    {GRADING_SCRIPT} loaded, but can't be shown: {error}
                </p>
            ) : load.kind === "broken" ? (
                <p className="bad">
                    {GRADING_SCRIPT} doesn't load: {load.message}
                </p>
            ) : load.kind === "missing" && agent ? (
                <p>
                    Waiting for <code>{GRADING_SCRIPT}</code> from the agent's server at <code>{agent}</code>. The page looks for it every 2 seconds. Is the server running there, started with this page's address? Chrome
                    asks once whether this site may use your local network: allow it.
                </p>
            ) : load.kind === "missing" && folder?.granted ? (
                <p>
                    Waiting for <code>{GRADING_SCRIPT}</code> in “{folder.name}”. The page looks for it every 2 seconds.
                </p>
            ) : elsewhere ? (
                <p>
                    This page is served from <code>{location.host}</code>, not from your review's folder, so it can't see the review yet. Either:
                </p>
            ) : load.kind === "missing" ? (
                <p>
                    Waiting for <code>{GRADING_SCRIPT}</code> in the same folder as this page. The page looks for it every 2 seconds.
                </p>
            ) : (
                <p>Loading {GRADING_SCRIPT}…</p>
            )}
            {elsewhere && (
                <div className="waiting-options">
                    <ol type="A">
                        <li>
                            <strong>Save this page into the review's folder</strong>, beside <code>{GRADING_SCRIPT}</code> and the PDF, and open it from there.{" "}
                            <button onClick={() => void downloadPage()}>Download review.html</button>
                        </li>
                        <li>
                            <strong>Have your agent serve the folder on this computer.</strong> Give it these instructions:
                            <pre className="for-agent">{forAgent}</pre>
                            <button
                                onClick={() =>
                                    void copyText(forAgent).then((ok) => {
                                        setCopied(ok);
                                        setTimeout(() => setCopied(false), 2000);
                                    })
                                }
                            >
                                {copied ? "Copied" : "Copy"}
                            </button>
                            <p>
                                Then open the link it gives you, or give its port here:{" "}
                                <input type="number" min={1} max={65535} value={port} onChange={(e) => setPort(e.target.value)} onKeyDown={(e) => e.key === "Enter" && connect()} aria-label="The agent's port" />{" "}
                                <button className="primary" onClick={connect}>
                                    Connect
                                </button>
                            </p>
                        </li>
                    </ol>
                    <p className="waiting-open">
                        <span className="muted">Or open the review here:</span>
                        {canUseFolders() && <button onClick={onFolder}>{folder && !folder.granted ? `Open “${folder.name}” again` : "Open the review's folder…"}</button>}
                        <label className="button">
                            Open {GRADING_SCRIPT}…
                            <input type="file" accept=".js,text/javascript" hidden onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
                        </label>
                    </p>
                </div>
            )}
            <p>
                This page shows grading an AI agent did on a blinded PDF of exam scans, for you to review. The agent writes <code>{GRADING_SCRIPT}</code> beside this page; you approve answers and write feedback, which
                this page saves as <code>{FEEDBACK_FILE}</code> for the agent.
            </p>
            <p>
                If you received a zip, extract it first and open review.html from the extracted folder. To start a grading, give an AI agent the <button onClick={onInstructions}>AI instructions</button>.
            </p>
            {dialog === "instructions" && <InstructionsDialog onClose={close} />}
        </div>
    );
}

function PdfPrompt({ name, error, onFile }: { name: string; error: string | null; onFile: (f: File) => void }) {
    const [over, setOver] = React.useState(false);
    return (
        <div
            className={`banner pdf-prompt${over ? " over" : ""}`}
            onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                const f = e.dataTransfer.files[0];
                if (f) onFile(f);
            }}
        >
            <span>
                To see the scans, open the PDF <strong>{name}</strong> (it is in the review's folder): drop it here or{" "}
                <label className="button primary">
                    choose it
                    <input type="file" accept="application/pdf,.pdf" hidden onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
                </label>
                . This browser keeps it, so it is asked for only once.
            </span>
            {error && <span className="bad">{error}</span>}
        </div>
    );
}

function Problems({ problems }: { problems: Problem[] }) {
    const errors = problems.filter((p) => p.severity === "error").length;
    const warnings = problems.filter((p) => p.severity === "warning").length;
    const notes = problems.length - errors - warnings;
    const parts = [errors && plural(errors, "error"), warnings && plural(warnings, "warning"), notes && plural(notes, "note")].filter(Boolean);
    return (
        <details className={`problems${errors ? " has-errors" : warnings ? "" : " only-notes"}`} open={errors > 0}>
            <summary>
                {parts.join(", ")} on {GRADING_SCRIPT}
                {errors > 0 && <span className="bad"> (the upload would refuse {errors === 1 ? "it" : "them"})</span>}
            </summary>
            <ul>
                {problems.map((p, k) => (
                    <li key={k} className={p.severity}>
                        {p.text}
                    </li>
                ))}
            </ul>
            <p className="hint">They are sent to the AI with your feedback.</p>
        </details>
    );
}

/** Feedback on the whole grading. */
function GeneralFeedback() {
    const ctx = React.useContext(Context);
    const items = ctx.feedback.feedback.filter((f) => f.on === "general");
    return (
        <section className="general">
            <h2>About the whole grading</h2>
            <Thread items={items} replies={ctx.model.data.replies} itemName={String} onChange={ctx.changeFeedback} />
            {ctx.composing === "general" ? (
                <Composer placeholder="Feedback on the whole grading…" onSubmit={(d) => ctx.addFeedback({ on: "general" }, d)} onCancel={() => ctx.setComposing(null)} />
            ) : (
                <button onClick={() => ctx.setComposing("general")}>Comment…</button>
            )}
        </section>
    );
}

function itemNamer(q: QuestionModel) {
    return (ref: ItemRef) => {
        const i = typeof ref === "number" ? q.items.find((x) => x.id === ref) : q.items.find((x) => sameText(x.description, ref));
        return i ? `${i.number}. ${i.description}` : String(ref);
    };
}

/**
 * The selected question's two parts, as steps: 1 Rubric → 2 Marking. Each says where it stands —
 * approved, to review, or not in ai-grading.js — and a click shows it. Either may come without the
 * other: the page shows whatever the AI gave.
 */
function StageSteps({ q, view, rubricOk, approved, onView }: { q: QuestionModel; view: Stage; rubricOk: boolean; approved: number; onView: (s: Stage) => void }) {
    type Step = { state: "done" | "active" | "skipped"; note: string };
    const rubric: Step = !q.rubricStage ? { state: "skipped", note: "none from the AI" } : rubricOk ? { state: "done", note: "approved" } : { state: "active", note: "to review" };
    const marking: Step = !q.graded
        ? { state: "skipped", note: "none from the AI yet" }
        : approved === q.answers.length && q.answers.length > 0
          ? { state: "done", note: `all ${q.answers.length} approved` }
          : {
                state: "active",
                note: `${approved} of ${q.answers.length} approved`,
            };
    const step = (n: number, s: Stage, label: string, st: Step) => (
        <li className={`step ${st.state}${view === s ? " shown" : ""}`}>
            <button disabled={st.state === "skipped"} onClick={() => onView(s)} aria-current={view === s ? "step" : undefined}>
                <span className="step-dot">{st.state === "done" ? "✓" : n}</span>
                <span className="step-text">
                    <span className="step-label">{label}</span>
                    <span className="step-note">{st.note}</span>
                </span>
            </button>
        </li>
    );
    return (
        <ol className="steps" aria-label={`Question ${q.number}'s stages`}>
            {step(1, "rubric", "Rubric", rubric)}
            {step(2, "marking", "Marking", marking)}
        </ol>
    );
}

function QuestionView({ q, view, visible, filterBar }: { q: QuestionModel; view: Stage; visible: Set<string>; filterBar: React.ReactNode }) {
    const ctx = React.useContext(Context);
    const items = ctx.feedback.feedback.filter((f) => f.on === "question" && f.question === q.number);
    const key = `question:${q.number}`;
    const head = (
        <header className="question-head">
            <span className={`stage-badge ${view}`}>{view === "rubric" ? "1 · Rubric" : "2 · Marking"}</span>
            <h2>
                Question {q.number}
                {q.title ? `: ${q.title}` : ""}
            </h2>
            <span className="muted">
                {q.weight} points, {q.scoring} scoring · {plural(q.answers.length, "answer")}
            </span>
            {view === "marking" && q.graded && q.mode && (
                <span className="tag" title="How the marking grades the question">
                    {MODE_NAMES[q.mode]}
                </span>
            )}
        </header>
    );
    if (view === "rubric" && q.rubricStage) {
        return (
            <article className="question">
                {head}
                <QuestionPrompt number={q.number} typed={q.review?.prompt} template={ctx.template} />
                {q.problems.length > 0 && <Problems problems={q.problems} />}
                <RubricStageView q={q} />
            </article>
        );
    }
    if (!q.graded) {
        return (
            <article className="question">
                {head}
                <p className="muted">{GRADING_SCRIPT} has no marking for this question yet.</p>
            </article>
        );
    }
    return (
        <article className="question">
            {head}
            <div className="question-info">
                <div>
                    <QuestionPrompt number={q.number} typed={q.review?.prompt} template={ctx.template} />
                    <QuestionsSummary q={q} />
                    <SpotCheckPanel q={q} view="marking" />
                    {q.review?.solution && (
                        <details className="solution">
                            <summary>Solution</summary>
                            <GsMarkdown text={q.review.solution} />
                        </details>
                    )}
                    <RubricTable q={q} />
                </div>
                <div>
                    {q.problems.length > 0 && <Problems problems={q.problems} />}
                    <Thread items={items} replies={ctx.model.data.replies} itemName={itemNamer(q)} onChange={ctx.changeFeedback} />
                    {ctx.composing === key ? (
                        <Composer
                            placeholder={`Feedback on question ${q.number}: its rubric, its approach…`}
                            onSubmit={(d) => ctx.addFeedback({ on: "question", question: q.number }, d)}
                            onCancel={() => ctx.setComposing(null)}
                        />
                    ) : (
                        <button onClick={() => ctx.setComposing(key)}>Comment on question {q.number}…</button>
                    )}
                </div>
            </div>
            {filterBar}
            {q.groups.map((g) => (
                <GroupView key={g.index} q={q} g={g} visible={visible} />
            ))}
            {q.ungrouped.some((a) => visible.has(a.key)) && (
                <section className="group ungrouped">
                    <header className="group-head">
                        <h3>In no group</h3>
                        <span className="muted">{plural(q.ungrouped.length, "answer")}</span>
                    </header>
                    {q.ungrouped
                        .filter((a) => visible.has(a.key))
                        .map((a) => (
                            <AnswerView key={a.key} q={q} a={a} />
                        ))}
                </section>
            )}
            {!q.answers.length && <p className="muted">No answers.</p>}
        </article>
    );
}

function GroupView({ q, g, visible }: { q: QuestionModel; g: GroupModel; visible: Set<string> }) {
    const ctx = React.useContext(Context);
    const shown = g.answers.filter((a) => visible.has(a.key));
    const [open, setOpen] = React.useState(true);
    if (!shown.length && g.answers.length) return null;
    const items = ctx.feedback.feedback.filter((f) => f.on === "group" && f.question === q.number && f.group === g.title);
    const allApproved = g.answers.length > 0 && g.answers.every((a) => ctx.status(a) === "approved");
    const key = `group:${q.number}:${g.title}`;
    return (
        <section className={`group${g.scan ? " scan-group" : ""}`}>
            <header className="group-head">
                <button className="quiet toggle" onClick={() => setOpen(!open)} aria-expanded={open}>
                    {open ? "▾" : "▸"}
                </button>
                <h3>
                    <GroupName title={g.title} />
                </h3>
                <span className="muted">
                    {plural(g.answers.length, "answer")}
                    {shown.length < g.answers.length ? ` (${shown.length} shown)` : ""}
                </span>
                {g.score !== null && (
                    <span className="score">
                        {g.score} / {q.weight}
                    </span>
                )}
                <span className="spacer" />
                <button onClick={() => ctx.approve(g.answers, !allApproved)} className={allApproved ? "approved" : ""} title="Approve every answer in the group as it is graded now">
                    {allApproved ? "✓ All approved" : "Approve all"}
                </button>
                <button onClick={() => ctx.setComposing(key)} disabled={ctx.composing === key}>
                    Comment on group…
                </button>
            </header>
            {open && (
                <>
                    <div className="group-info">
                        {g.scan ? <p className="hint">Answers whose scan may be wrong: left ungraded, for a person to check.</p> : <GradeView grade={g.grade} score={g.score} q={q} />}
                        {g.reasoning && (
                            <div className="reasoning">
                                <span className="label">AI's reasoning</span>
                                <GsMarkdown text={g.reasoning} />
                            </div>
                        )}
                        <Thread items={items} replies={ctx.model.data.replies} itemName={itemNamer(q)} onChange={ctx.changeFeedback} />
                        {ctx.composing === key && (
                            <Composer
                                placeholder={`Feedback on the group “${g.title}”…`}
                                items={g.scan ? undefined : q.items}
                                current={g.grade}
                                onSubmit={(d) => ctx.addFeedback({ on: "group", question: q.number, group: g.title }, d)}
                                onCancel={() => ctx.setComposing(null)}
                            />
                        )}
                    </div>
                    {shown.map((a) => (
                        <AnswerView key={a.key} q={q} a={a} />
                    ))}
                </>
            )}
        </section>
    );
}

function AnswerView({ q, a }: { q: QuestionModel; a: AnswerModel }) {
    const ctx = React.useContext(Context);
    const [picking, setPicking] = React.useState(false);
    const [pin, setPin] = React.useState<{
        region: number;
        at: [number, number];
    } | null>(null);
    const [composeOn, setComposeOn] = React.useState<{
        on: FeedbackTarget;
        annotation?: number;
    }>({ on: "answer" });
    const status = ctx.status(a);
    const composing = ctx.composing === `answer:${a.key}`;
    const items = ctx.feedback.feedback.filter((f) => f.question === q.number && f.submission === a.submission);
    const pinned = items.filter((f) => f.pin);
    const pinNumber = (f: Feedback) => (f.pin ? pinned.indexOf(f) + 1 : null);
    const pins: PinMark[] = pinned.map((f, k) => ({
        n: k + 1,
        region: f.pin!.region,
        at: f.pin!.at,
        open: f.status === "open",
    }));
    if (pin && composing)
        pins.push({
            n: pinned.length + 1,
            region: pin.region,
            at: pin.at,
            open: true,
        });
    const itemOf = (key: number) => {
        const i = q.items.find((x) => x.key === key);
        return i ? { number: i.number, description: i.description } : null;
    };
    // Closed (added, cancelled, or another answer's opened): what it was about, and its pin, are forgotten.
    React.useEffect(() => {
        if (!composing) {
            setPin(null);
            setComposeOn({ on: "answer" });
        }
    }, [composing]);
    const startComposing = (on: FeedbackTarget, annotation?: number) => {
        setComposeOn({ on, annotation });
        ctx.setComposing(`answer:${a.key}`);
    };
    const where = a.review?.where ?? [];
    const groups = q.groups.map((g) => g.title);
    const describe = (f: Feedback) => (f.on === "annotation" ? `on annotation ${(f.annotation ?? 0) + 1}` : f.on === "transcription" ? "on the transcription" : null);
    const waiting = items.some((f) => awaitingReply(f, ctx.model.data.replies));
    const replied = items.some((f) => f.status === "open" && repliesTo(f, ctx.model.data.replies).length && !awaitingReply(f, ctx.model.data.replies));
    return (
        <article
            id={`answer-${a.key}`}
            data-submission={a.submission}
            className={`answer ${status}${a.doubts.length ? " doubtful" : ""}${ctx.focused === a.key ? " focused" : ""}${ctx.changed.has(a.key) ? " changed-since" : ""}`}
            onClick={() => ctx.setFocused(a.key)}
        >
            <header className="answer-head">
                <h4>Submission {a.blinded ?? "?"}</h4>
                <span className="muted" title="Submission id">
                    #{a.submission}
                </span>
                {a.score !== null && (
                    <span className="score">
                        {a.score} / {q.weight}
                    </span>
                )}
                {a.membership !== null && <Confidence value={a.membership} label="confidence" />}
                {a.doubts.length > 0 && (
                    <span className="tag bad" title={a.doubts.join("; ")}>
                        low confidence
                    </span>
                )}
                {ctx.changed.has(a.key) && <WhatChanged className="tag info" label="changed by the AI" lines={changeLines(ctx.changesOf(a, "opened"))} />}
                {status === "changed" && <WhatChanged className="tag warn" label="changed since you approved" lines={changeLines(ctx.changesOf(a, "approved"))} />}
                {waiting && <span className="tag">waiting for the AI</span>}
                {replied && <span className="tag attention">the AI replied</span>}
                <span className="spacer" />
                <button className={status === "approved" ? "approved" : status === "changed" ? "primary" : ""} onClick={() => ctx.approve([a], status !== "approved")} title="Approve this answer's grading (a)">
                    {status === "approved" ? "✓ Approved" : status === "changed" ? "Approve again" : "Approve"}
                </button>
                <button onClick={() => startComposing("answer")} disabled={composing && composeOn.on === "answer"} title="Comment on this answer (c)">
                    Comment
                </button>
                <button className={picking ? "primary" : ""} onClick={() => setPicking(!picking)} title="Click on the scan to pin a comment there">
                    ⌖ Pin
                </button>
            </header>
            <div className="answer-body">
                <div className="scans">
                    {where.length ? (
                        where.map((w, k) => (
                            <ScanRegion
                                key={k}
                                pdf={ctx.pdf}
                                where={w}
                                region={k}
                                annotations={a.annotations.filter((n) => n.region === k)}
                                pins={pins.filter((p) => p.region === k)}
                                item={itemOf}
                                label={`Submission ${a.blinded ?? a.submission}'s answer to question ${q.number}${where.length > 1 ? `, part ${k + 1}` : ""}`}
                                picking={picking}
                                onPick={(region, at) => {
                                    setPin({ region, at });
                                    setPicking(false);
                                    startComposing("answer");
                                }}
                                onShowPage={() => ctx.showPage(w.pdf_page, w)}
                            />
                        ))
                    ) : (
                        <div className="scan-placeholder">No place in the PDF given.</div>
                    )}
                </div>
                <div className="answer-side">
                    <div className="block">
                        <div className="block-head">
                            <span className="label">Transcription</span>
                            <button className="quiet small" onClick={() => startComposing("transcription")} disabled={composing && composeOn.on === "transcription"} title="Say what the transcription gets wrong">
                                ✎︎
                            </button>
                        </div>
                        <TranscriptionView t={a.review?.transcription} />
                    </div>
                    <div className="block">
                        <span className="label">Grade</span>
                        {a.group?.scan ? (
                            <p className="hint">
                                In <GroupName title={a.group.title} />: not graded.
                            </p>
                        ) : (
                            <GradeView grade={a.grade} score={a.score} q={q} from={a.gradeFrom} />
                        )}
                    </div>
                    {a.annotations.length > 0 && (
                        <div className="block">
                            <span className="label">Annotations</span>
                            <AnnotationList
                                annotations={a.annotations}
                                item={itemOf}
                                onComment={(k) => startComposing("annotation", k)}
                                commenting={composing && composeOn.on === "annotation" ? (composeOn.annotation ?? null) : null}
                            />
                        </div>
                    )}
                    {a.review?.reasoning && (
                        <div className="block reasoning">
                            <span className="label">AI's reasoning</span>
                            <GsMarkdown text={a.review.reasoning} />
                        </div>
                    )}
                    <Thread items={items} replies={ctx.model.data.replies} pinNumber={pinNumber} describe={describe} itemName={itemNamer(q)} onChange={ctx.changeFeedback} />
                    {composing && (
                        <Composer
                            placeholder={
                                composeOn.on === "transcription"
                                    ? "What the transcription gets wrong…"
                                    : composeOn.on === "annotation"
                                      ? `About annotation ${(composeOn.annotation ?? 0) + 1}…`
                                      : "Feedback on this answer…"
                            }
                            items={composeOn.on === "answer" && !a.group?.scan ? q.items : undefined}
                            current={a.grade}
                            groups={composeOn.on === "answer" ? groups : undefined}
                            currentGroup={a.group?.title ?? null}
                            pinned={!!pin}
                            onSubmit={(d) => {
                                ctx.addFeedback(
                                    {
                                        on: composeOn.on,
                                        question: q.number,
                                        submission: a.submission,
                                        ...(composeOn.annotation !== undefined ? { annotation: composeOn.annotation } : {}),
                                        ...(pin ? { pin } : {}),
                                    },
                                    d,
                                );
                                setPin(null);
                            }}
                            onCancel={() => {
                                ctx.setComposing(null);
                                setPin(null);
                            }}
                        />
                    )}
                </div>
            </div>
        </article>
    );
}

function InstructionsDialog({ onClose }: { onClose: () => void }) {
    const text = instructionsText();
    const [copied, setCopied] = React.useState(false);
    return (
        <Dialog title="Instructions for the AI" onClose={onClose} wide>
            <p>
                Give these to the grading agent (or point it at review.html: they are at the top of the file). They say how to write {GRADING_SCRIPT}, how to transcribe, and how to act on {FEEDBACK_FILE}.
            </p>
            <div className="buttons">
                <button className="primary" onClick={() => copyText(text).then(setCopied)}>
                    {copied ? "✓ Copied" : "Copy"}
                </button>
                <button onClick={() => download("ai-instructions.md", text, "text/markdown")}>Download</button>
            </div>
            <pre className="instructions">{text}</pre>
        </Dialog>
    );
}

function ExportDialog({ model, status, feedback, onClose }: { model: Model; status: (a: AnswerModel) => Status; feedback: FeedbackFile; onClose: () => void }) {
    const [only, setOnly] = React.useState(false);
    const graded = model.questions.filter((q) => q.graded);
    /** The questions whose grading is downloaded (all of them at first). */
    const [chosen, setChosen] = React.useState<Set<string>>(() => new Set(graded.map((q) => q.number)));
    const these = graded.filter((q) => chosen.has(q.number));
    const keep =
        only || these.length < graded.length
            ? (q: string, s: number) => {
                  if (!chosen.has(q)) return false;
                  if (!only) return true;
                  const a = model.answer(`${q}/${s}`);
                  return !!a && status(a) === "approved";
              }
            : null;
    const approvedIn = (q: QuestionModel) => q.answers.filter((a) => status(a) === "approved").length;
    const all = these.flatMap((q) => q.answers);
    const approved = all.filter((a) => status(a) === "approved").length;
    const open = feedback.feedback.filter((f) => f.status === "open" && (!("question" in f) || !f.question || chosen.has(f.question))).length;
    const errors = [...model.problems, ...these.flatMap((q) => q.problems)].filter((p) => p.severity === "error").length;
    // Items the grading names that the grading site's rubric doesn't have yet: their points go in the file (new_rubric_items), and in rubric.json.
    const needing = these.filter((q) => q.items.some((i) => i.proposed));
    const rubric = rubricFile(model.data, feedback.rubrics, needing.map((q) => q.number));
    const rubricText = JSON.stringify(rubric, null, 2) + "\n";
    const pointsOf = (n: string, i: { description: string; points: number }) => {
        const entry = rubric.questions.find((x) => x.number === n)?.rubric.find((r) => r.type === "item" && sameText(r.description, i.description));
        return entry?.type === "item" ? entry.points : i.points;
    };
    // The grading, each question with the items to add to the rubric and their points (for the upload tool to add them so).
    const exported = exportGrading(model, keep);
    const grading = {
        ...exported,
        questions: exported.questions.map((gq) => {
            const q = needing.find((x) => x.number === gq.number);
            const adding = q ? q.items.filter((i) => i.proposed).map((i) => ({ description: i.description, points: pointsOf(q.number, i) })) : [];
            const { number, ...rest } = gq;
            return adding.length ? { number, new_rubric_items: adding, ...rest } : gq;
        }),
    };
    const text = JSON.stringify(grading, null, 2) + "\n";
    return (
        <Dialog title="Download grading" onClose={onClose} wide>
            <p>
                The AI's grading as an <em>offline-grading</em> file, for the canvas-quiz-stats userscript's <strong>Upload external grading</strong> tool (on the assignment's Grade Submissions page).
            </p>
            {graded.map((q) => (
                <label key={q.number} className="check">
                    <input
                        type="checkbox"
                        checked={chosen.has(q.number)}
                        onChange={(e) => {
                            const next = new Set(chosen);
                            e.target.checked ? next.add(q.number) : next.delete(q.number);
                            setChosen(next);
                        }}
                    />
                    Question {q.number}
                    {q.title ? `: ${q.title}` : ""}{" "}
                    <span className="muted">
                        ({approvedIn(q)} of {q.answers.length} approved)
                    </span>
                </label>
            ))}
            <hr />
            <label className="check">
                <input type="radio" checked={!only} onChange={() => setOnly(false)} /> All grading
            </label>
            <label className="check">
                <input type="radio" checked={only} onChange={() => setOnly(true)} /> Only grading you approved ({approved} of {all.length})
            </label>
            {open > 0 && <p className="warn">{plural(open, "piece", "pieces")} of feedback are still open.</p>}
            {errors > 0 && <p className="bad">The upload would refuse {plural(errors, "thing")} in it: see the problems listed with each question.</p>}
            {needing.length > 0 && (
                <div className="export-rubric">
                    <p>
                        The grading site's rubric doesn't have these items yet. The file gives their points, so the upload tool's <strong>Add them to the rubric…</strong> adds them with these; or upload <strong>rubric.json</strong>, the whole rubric, with the <strong>Rubric JSON</strong> tool first.
                    </p>
                    <ul>
                        {needing.flatMap((q) =>
                            q.items
                                .filter((i) => i.proposed)
                                .map((i) => (
                                    <li key={`${q.number}:${i.key}`}>
                                        <span className="muted">{q.number}</span> <span className="export-item">
                                            <GsMarkdown text={i.description} />
                                        </span>{" "}
                                        <strong>{signed(pointsOf(q.number, i))}</strong>
                                    </li>
                                )),
                        )}
                    </ul>
                    <FileActions name="rubric.json" text={rubricText} primary={false} />
                </div>
            )}
            <FileActions name="offline-grading.json" text={text} disabled={!grading.questions?.length} />
        </Dialog>
    );
}

function RubricExportDialog({ model, feedback, onClose }: { model: Model; feedback: FeedbackFile; onClose: () => void }) {
    const reviewed = model.questions.filter((q) => q.rubricStage);
    const isApproved = (n: string) => feedback.rubrics.some((r) => r.question === n && r.status === "approved");
    const [chosen, setChosen] = React.useState<Set<string>>(() => new Set(reviewed.filter((q) => isApproved(q.number)).map((q) => q.number)));
    const text = JSON.stringify(rubricFile(model.data, feedback.rubrics, [...chosen]), null, 2) + "\n";
    return (
        <Dialog title="Export rubric" onClose={onClose} wide>
            <p>
                The rubric you settled on, as a <em>rubric</em> file for the canvas-quiz-stats userscript's <strong>Rubric JSON</strong> tool (on the assignment's rubric page). Upload it before the grading, so
                that the grading site has the items the grading names.
            </p>
            {reviewed.length ? (
                reviewed.map((q) => (
                    <label key={q.number} className="check">
                        <input
                            type="checkbox"
                            checked={chosen.has(q.number)}
                            onChange={(e) => {
                                const next = new Set(chosen);
                                e.target.checked ? next.add(q.number) : next.delete(q.number);
                                setChosen(next);
                            }}
                        />
                        Question {q.number}
                        {q.title ? `: ${q.title}` : ""} <span className={isApproved(q.number) ? "tag" : "tag warn"}>{isApproved(q.number) ? "approved" : "not approved yet"}</span>
                    </label>
                ))
            ) : (
                <p className="muted">No question's rubric was reviewed.</p>
            )}
            <FileActions name="rubric.json" text={text} disabled={!chosen.size} />
        </Dialog>
    );
}

/** When the page can't reach the agent: save the feedback as a file, beside review.html, for it. */
function SendDialog({ onClose, file, onTaken, onConnect }: { onClose: () => void; file: () => string; onTaken: () => void; onConnect: (() => void) | null }) {
    const folder = pageFolder();
    return (
        <Dialog title="Send to agent" onClose={onClose}>
            <p>This page can't reach the agent by itself, so it hands the feedback over as a file:</p>
            <ol className="steps-list">
                <li>
                    <FileActions name={FEEDBACK_FILE} text={file} onTaken={onTaken} />
                </li>
                <li>
                    Put it in the review's folder, beside {GRADING_SCRIPT}
                    {folder ? ":" : "."}
                    {folder && <code className="path">{folder}</code>}
                    <span className="hint">
                        {" "}
                        If the browser saved it in your Downloads folder, move it there (replacing the old one). Firefox can ask where to save each download: Settings → Downloads → Always ask you where to save files.
                    </span>
                </li>
                <li>Tell the agent to act on your feedback (or, copied, paste it to the agent).</li>
            </ol>
            {onConnect && (
                <p className="hint">
                    Or{" "}
                    <button className="small" onClick={onConnect}>
                        connect this page's folder
                    </button>{" "}
                    once, and <em>Send to agent</em> saves the file there itself.
                </p>
            )}
            <p className="hint">If the agent runs a server for this page, open the page from the address it gives you instead: your feedback then goes straight to it.</p>
        </Dialog>
    );
}

function HelpDialog({ onClose }: { onClose: () => void }) {
    return (
        <Dialog title="How to review" onClose={onClose}>
            <ul className="help">
                <li>
                    The AI writes <code>{GRADING_SCRIPT}</code>; this page reloads it every 2 seconds and shows each change (the dot by the revision is green while it is read).
                </li>
                <li>
                    Each question has two parts, shown under it in the list: <strong>1 Rubric</strong> and <strong>2 Marking</strong>, each there if the AI gave it. In the rubric, edit the AI's proposed rubric in place
                    (its examples show when each item applies), decide the borderline answers (<em>Agree with the AI</em>, or <em>Decide…</em>: pick items, comment, or both), look over the proposed groups, and{" "}
                    <strong>Approve rubric</strong>: the AI's marking is then to follow it.
                    <em>Export rubric</em> (in ⋯) gives the rubric file for the userscript's Rubric JSON tool.
                </li>
                <li>
                    <strong>Approve</strong> answers whose grading is right. If the AI later changes one, it is marked “changed since you approved”.
                </li>
                <li>
                    <strong>Comment</strong> on an answer, its transcription, an annotation (✎︎), its group, its question, or the whole grading. <strong>⌖ Pin</strong> puts a comment at a place on the scan. A comment can
                    suggest a grade or a group.
                </li>
                <li>
                    <strong>Send to agent</strong> (<kbd>Ctrl</kbd>+<kbd>S</kbd>) hands your feedback to the AI: straight to it if it serves this page; into the review's folder if you connected it (Chrome, Edge: ⋯ menu);
                    otherwise as a file, <code>{FEEDBACK_FILE}</code>, for you to put beside review.html. Straight to it or into the folder, each change goes by itself, a moment after you
                    make it. Then ask the AI to act on it, if it isn't watching for it.
                </li>
                <li>The AI's replies appear under your comments. Resolve what is settled, or reply.</li>
                <li>
                    Keys: <kbd>j</kbd>/<kbd>k</kbd> next/previous answer, <kbd>a</kbd> approve, <kbd>c</kbd> comment, <kbd>Ctrl</kbd>+<kbd>S</kbd> save, <kbd>?</kbd> this help.
                </li>
                <li>
                    Every change you make can be undone, wherever you are on the page: <strong>↶</strong> / <strong>↷</strong> in the header, or <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+
                    <kbd>Z</kbd>. Undoing takes you to where the change was.
                </li>
                <li>
                    Reloading the page starts afresh, with no feedback. When the page is served by the agent, what you hadn't sent goes to it as the page closes; opened from disk, send it before you reload or close the
                    page.
                </li>
            </ul>
        </Dialog>
    );
}
