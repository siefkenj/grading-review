/**
 * Questions for You: the agent's questions about a question. General ones (policy, affecting a lot
 * of the grading) are answered by an option or in words; "Check my conclusion" ones show an answer
 * beside the grade the agent gave it (in the whole rubric), answered Yes, or No with the grade it
 * should have and why.
 */
import React from "react";
import { GsMarkdown } from "./grading/markdown";
import { Composer, Dialog, RubricSelection, Thread } from "./components";
import { Context } from "./context";
import type { Ask, Feedback, Snippet } from "./formats";
import type { ItemInfo, QuestionModel } from "./model";
import { BorderlineCard, GradeInRubric, SnippetView, useRubricInUse } from "./RubricStage";
import { sameText } from "./rubric-model";

/** A reference to an answer in the agent's text: `{{<submission id>}}`. */
const REF = /\{\{\s*(\d+)\s*\}\}/g;

/** The agent's text with its references to answers (`{{5817165}}`) as their numbers (**#1**). */
function withRefs(text: string, blinded: (s: number) => number | string) {
    return text.replace(REF, (_, id) => `**#${blinded(Number(id))}**`);
}

/** The answers a question refers to: its list, then those named in its text (whole regions), each once. */
function referred(ask: Ask): Snippet[] {
    const out: Snippet[] = (ask.refers_to ?? []).map((r) => (typeof r === "number" ? { submission: r } : r));
    for (const text of [ask.text, ask.reasoning ?? "", ...(ask.options ?? [])]) {
        for (const m of text.matchAll(REF)) {
            const id = Number(m[1]);
            if (id !== ask.submission && !out.some((x) => x.submission === id)) out.push({ submission: id });
        }
    }
    return out;
}

/** The borderline cases of `q` not decided yet: those with no feedback on them. */
export function undecidedBorderline(q: QuestionModel, feedback: Feedback[]) {
    return (q.rubricStage?.borderline ?? []).filter(({ b }) => !feedback.some((f) => f.on === "borderline" && f.question === q.number && f.borderline === b.id));
}

/** Everything of `q` waiting for the reviewer: questions not answered, borderline cases not decided. */
export const waitingForYou = (q: QuestionModel, feedback: Feedback[]) => unansweredAsks(q, feedback).length + undecidedBorderline(q, feedback).length;

/** The questions of `q` not answered yet (no answer, or only resolved ones that were reopened…): those with no open or resolved answer. */
export function unansweredAsks(q: QuestionModel, feedback: Feedback[]) {
    return (q.review?.questions_for_you ?? []).filter((a) => !a.answered && !feedback.some((f) => f.on === "ask" && f.question === q.number && f.ask === a.id));
}

/** The kinds of things for the reviewer, as the panel lists them. */
export type AskKind = Ask["kind"] | "borderline";
const KINDS: { kind: AskKind; name: string; hint: string }[] = [
    { kind: "general", name: "General", hint: "Questions that affect a lot of the grading" },
    { kind: "check", name: "Check my conclusion", hint: "Spot checks: did the AI grade these answers the way you want?" },
    { kind: "borderline", name: "Borderline cases for review", hint: "Answers the rubric doesn't settle: your decision is the rule for answers like them" },
];
export const asksSection = (kind: AskKind) => `asks-${kind}`;

/** Questions for You, in short: how many of each kind, and how many to answer; a click goes through them. */
export function QuestionsSummary({ q }: { q: QuestionModel }) {
    const ctx = React.useContext(Context);
    const asks = q.review?.questions_for_you ?? [];
    const borderline = q.rubricStage?.borderline ?? [];
    if (!asks.length && !borderline.length) return null;
    const unanswered = new Set(unansweredAsks(q, ctx.feedback.feedback).map((a) => a.id));
    const undecided = new Set(undecidedBorderline(q, ctx.feedback.feedback).map(({ b }) => b.id));
    return (
        <section className="framed asks-panel" aria-label="Questions for you">
            <span className="framed-label">Questions for you</span>
            <div className="framed-body asks-summary">
                {KINDS.map(({ kind, name, hint }) => {
                    const these = kind === "borderline" ? borderline.map(({ b }) => b) : asks.filter((a) => a.kind === kind);
                    if (!these.length) return null;
                    const open = these.filter((a) => (kind === "borderline" ? undecided.has(a.id) : unanswered.has(a.id))).length;
                    const [one, many, todo] = kind === "borderline" ? ["case", "cases", "to decide"] : ["question", "questions", "to answer"];
                    return (
                        <a
                            key={kind}
                            className="asks-kind"
                            href={`#/q/${encodeURIComponent(q.number)}/${q.graded && !q.rubricStage ? "marking" : "rubric"}/${asksSection(kind)}`}
                            onClick={(e) => {
                                e.preventDefault();
                                ctx.goToSection(q.number, asksSection(kind));
                            }}
                            title={hint}
                        >
                            <strong>{name}</strong>
                            <span className="muted">
                                {these.length} {these.length === 1 ? one : many}
                            </span>
                            {open ? (
                                <span className="asks-open">
                                    {open} {todo}
                                </span>
                            ) : (
                                <span className="asks-done">✓ all {kind === "borderline" ? "decided" : "answered"}</span>
                            )}
                            <span className="go">›</span>
                        </a>
                    );
                })}
            </div>
        </section>
    );
}

/** One kind of question, one at a time: Previous / Next (and ← →); answering one goes on to the next not answered. */
export function AsksDialog({ q, kind, onClose }: { q: QuestionModel; kind: AskKind; onClose: () => void }) {
    const ctx = React.useContext(Context);
    const rubric = useRubricInUse(q);
    const cases = q.rubricStage?.borderline ?? [];
    const these: { id: string }[] = kind === "borderline" ? cases.map(({ b }) => b) : (q.review?.questions_for_you ?? []).filter((a) => a.kind === kind);
    const unanswered = new Set(kind === "borderline" ? undecidedBorderline(q, ctx.feedback.feedback).map(({ b }) => b.id) : unansweredAsks(q, ctx.feedback.feedback).map((a) => a.id));
    const [at, setAt] = React.useState(() =>
        Math.max(
            0,
            these.findIndex((a) => unanswered.has(a.id)),
        ),
    );
    const k = Math.min(at, these.length - 1);
    const go = (by: number) => setAt((x) => Math.max(0, Math.min(these.length - 1, x + by)));
    React.useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target as HTMLElement).tagName)) return;
            // Not while the whole page is shown over it (wherever the focus is).
            if ([...document.querySelectorAll("dialog[open]")].some((d) => !d.querySelector(".asks-nav"))) return;
            if (e.key === "ArrowRight") go(1);
            else if (e.key === "ArrowLeft") go(-1);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    });
    const name = KINDS.find((x) => x.kind === kind)!.name;
    if (!these.length) {
        return (
            <Dialog title={`Questions for you: ${name}`} onClose={onClose}>
                <p className="muted">Nothing of this kind.</p>
            </Dialog>
        );
    }
    const onAnswered = () => {
        // On to the next question not answered (after this one, else from the start).
        const order = [...these.slice(k + 1), ...these.slice(0, k)];
        const next = order.find((a) => unanswered.has(a.id) && a.id !== these[k].id);
        if (next) setAt(these.indexOf(next));
    };
    return (
        <Dialog title={`Questions for you: ${name}`} onClose={onClose} wide>
            <div className="asks-nav">
                <button onClick={() => go(-1)} disabled={k === 0}>
                    ‹ Previous
                </button>
                <span className="asks-dots">
                    {these.map((a, j) => (
                        <button
                            key={a.id}
                            className={`dot-button${j === k ? " current" : ""}${unanswered.has(a.id) ? "" : " done"}`}
                            onClick={() => setAt(j)}
                            title={`Question for you ${j + 1}${unanswered.has(a.id) ? "" : " (answered)"}`}
                        >
                            {j + 1}
                        </button>
                    ))}
                </span>
                <span className="muted">
                    {k + 1} of {these.length}
                </span>
                <span className="spacer" />
                <button onClick={() => go(1)} disabled={k === these.length - 1}>
                    Next ›
                </button>
            </div>
            {kind === "borderline" ? (
                <BorderlineCard key={these[k].id} q={q} b={cases[k].b} suggestion={cases[k].suggestion} items={rubric.infos} onDecided={onAnswered} />
            ) : (
                <AskCard key={these[k].id} q={q} ask={these[k] as Ask} onAnswered={onAnswered} />
            )}
        </Dialog>
    );
}

function AskCard({ q, ask, onAnswered }: { q: QuestionModel; ask: Ask; onAnswered?: () => void }) {
    const ctx = React.useContext(Context);
    const key = `ask:${q.number}:${ask.id}`;
    const [choice, setChoice] = React.useState<string | null>(null);
    const answers = ctx.feedback.feedback.filter((f) => f.on === "ask" && f.question === q.number && f.ask === ask.id);
    const blinded = (s: number) => q.review?.answers.find((a) => a.submission === s)?.blinded ?? s;
    const refs = referred(ask);
    // Answered: the agent recorded the answer (it acted on it), or the reviewer answered it here.
    const answered = !!ask.answered || answers.length > 0;
    const target = { on: "ask" as const, question: q.number, ask: ask.id, ...(ask.submission !== undefined ? { submission: ask.submission } : {}) };
    const answer = (c: string | null, text: string, extra: Partial<Feedback> = {}) => {
        ctx.addFeedback({ ...target, ...(c ? { choice: c } : {}) }, { text, ...extra });
        setChoice(null);
        onAnswered?.();
    };
    // The rubric to pick a grade from (a check answered no): the marking's, else the one in use for the rubric review.
    const inUse = useRubricInUse(q);
    const items: ItemInfo[] = q.graded || !q.rubricStage ? q.items : inUse.infos;
    const agentGrade = ask.grade
        ? {
              items: items.filter((i) => ask.grade!.rubric_items.some((r) => (typeof r === "number" ? i.id === r : sameText(i.description, String(r))))),
              unknown: [],
              adjustment: ask.grade.adjustment ?? null,
              comment: null,
              confidence: null,
          }
        : null;
    return (
        <div className={`ask-card framed-body${answered ? " answered" : ""}`}>
            <div className="ask-head">
                <span className={`tag ${ask.kind === "check" ? "info" : "warn"}`}>{ask.kind === "check" ? "Check my conclusion" : "General"}</span>
                <span className="muted">
                    Question {q.number}
                    {q.title ? `: ${q.title}` : ""}
                </span>
                {ask.kind === "check" && ask.submission !== undefined && <span className="muted">· Submission {q.review?.answers.find((a) => a.submission === ask.submission)?.blinded ?? ask.submission}</span>}
                {answered && <span className="tag answered-tag">✓ answered</span>}
            </div>
            <div className="ask-text">
                <GsMarkdown text={withRefs(ask.text, blinded)} />
            </div>
            {ask.kind === "check" && ask.submission !== undefined && (
                <div className="borderline-row">
                    <SnippetView q={q} s={{ submission: ask.submission, region: ask.region, box: ask.box }} wide bare zoom urgent reading />
                    {ask.grade && (
                        <div className="suggestion">
                            <span className="label">The AI gave</span>
                            <AskGrade q={q} ask={ask} />
                        </div>
                    )}
                </div>
            )}
            {ask.reasoning && (
                <div className="rationale">
                    <GsMarkdown text={withRefs(ask.reasoning, blinded)} />
                </div>
            )}
            {refs.length > 0 && (
                <div className="ask-refs">
                    <span className="label">{refs.length === 1 ? "The answer it refers to" : `The ${refs.length} answers it refers to`}</span>
                    <div className="ref-grid">
                        {refs.map((r) => {
                            const where = q.review?.answers.find((a) => a.submission === r.submission)?.where?.[r.region ?? 0];
                            return (
                                <figure key={r.submission} className="ref-card" onClick={() => where && ctx.showPage(where.pdf_page, where)} title="Show the whole page">
                                    <span className="scan-badge">
                                        #{blinded(r.submission)}
                                        {where ? ` p. ${where.pdf_page}` : ""}
                                    </span>
                                    <SnippetView q={q} s={r} bare urgent reading />
                                    {r.note && (
                                        <figcaption>
                                            <GsMarkdown text={withRefs(r.note, blinded)} />
                                        </figcaption>
                                    )}
                                </figure>
                            );
                        })}
                    </div>
                </div>
            )}
            {ask.answered && (
                <div className="ask-answered">
                    <span className="label">You answered</span>
                    <GsMarkdown text={withRefs(ask.answered, blinded)} />
                </div>
            )}
            <Thread
                items={answers}
                replies={ctx.model.data.replies}
                itemName={String}
                describe={(f) => (f.choice ? `you answered: ${f.choice === "yes" ? "Yes" : f.choice === "no" ? "No" : f.choice}` : null)}
                onChange={ctx.changeFeedback}
            />
            {!answered &&
                (ctx.composing === key ? (
                    <Composer
                        placeholder={choice === "no" ? "What it should get, and why…" : choice ? "Anything to add (optional)…" : "Your answer…"}
                        items={choice === "no" ? items : undefined}
                        current={choice === "no" ? agentGrade : undefined}
                        proposeFirst={choice === "no"}
                        onSubmit={(d) => {
                            answer(choice, d.text || (choice ? "" : d.text), d.proposed_grade ? { proposed_grade: d.proposed_grade } : {});
                            ctx.setComposing(null);
                        }}
                        onCancel={() => {
                            setChoice(null);
                            ctx.setComposing(null);
                        }}
                    />
                ) : (
                    <div className="buttons ask-buttons">
                        {ask.kind === "check" ? (
                            <>
                                <button onClick={() => answer("yes", "Yes.")} title="The grade is the one you want">
                                    Yes
                                </button>
                                <button
                                    onClick={() => {
                                        setChoice("no");
                                        ctx.setComposing(key);
                                    }}
                                    title="Pick the grade it should get, and say why"
                                >
                                    No…
                                </button>
                            </>
                        ) : (
                            (ask.options ?? []).map((o) => (
                                <button key={o} className="option-button" onClick={() => answer(o, o)} title="Answer with this">
                                    <GsMarkdown text={withRefs(o, blinded)} />
                                </button>
                            ))
                        )}
                        <button
                            className="quiet"
                            onClick={() => {
                                setChoice(null);
                                ctx.setComposing(key);
                            }}
                        >
                            Answer in words…
                        </button>
                    </div>
                ))}
        </div>
    );
}

/** The grade the agent gave (a check), in the whole rubric: the marking's if the question is marked, else the one in use. */
function AskGrade({ q, ask }: { q: QuestionModel; ask: Ask }) {
    if (q.rubricStage && !q.graded) {
        return <GradeInRubric q={q} refs={ask.grade!.rubric_items} adjustment={ask.grade!.adjustment} compact />;
    }
    const keys = new Set(q.items.filter((i) => ask.grade!.rubric_items.some((r) => (typeof r === "number" ? i.id === r : sameText(i.description, String(r))))).map((i) => i.key));
    const missing = ask.grade!.rubric_items.filter((r) => !q.items.some((i) => (typeof r === "number" ? i.id === r : sameText(i.description, String(r))))).map(String);
    const total = (q.scoring === "negative" ? q.weight : 0) + q.items.filter((i) => keys.has(i.key)).reduce((s, i) => s + i.points, 0) + (ask.grade!.adjustment ?? 0);
    return <RubricSelection items={q.items} selected={keys} score={Math.min(q.weight, Math.max(0, total))} weight={q.weight} missing={missing} adjustment={ask.grade!.adjustment ?? null} compact />;
}
