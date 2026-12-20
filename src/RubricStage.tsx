/**
 * A question's rubric review. The agent's proposed rubric (or its assessment of the one
 * there is), which the reviewer edits in place (wording, points, items added, removed, moved), with
 * examples of each item; the borderline answers, which the reviewer settles by picking items, by
 * comment, or both; and whether to grade in groups, with the groups proposed. Approving the rubric
 * tells the agent to mark with it.
 */
import React from "react";
import { GsMarkdown } from "./grading/markdown";
import { regionBounds } from "./grading/region-view";
import { AnswerCards, SelectRow, useAnswerView, type ReadingMode } from "./AnswerGrid";
import { Composer, Confidence, Dialog, flash, GroupName, plural, ReadingOverlay, ReviewedToggle, RubricSelection, signed, Thread, Transcribed, useOverlaySizes, type RubricLine } from "./components";
import { Context } from "./context";
import { QuestionsSummary } from "./Asks";
import { SpotCheckPanel } from "./SpotCheck";
import type { ItemRef } from "./grading/offline-format";
import { fingerprint, GRADING_MODES, MODE_NAMES, type Feedback, type ProposedGroup, type GradingMode, type ReviewAnswer, type RubricDecision, type Snippet } from "./formats";
import { DOUBT_THRESHOLD, placedPieces, type ItemInfo, type QuestionModel } from "./model";
import { renderCrop, type RegionCrop } from "./pdf";
import { changeLines, groupChanges } from "./changes";
import { isEdited, originalOf, originalRubric, proposesChange, rubricInUse, sameText, type ProposedGrade, type ProposedItemModel, type RubricStageModel } from "./rubric-model";

type Items = RubricDecision["items"];

/**
 * The rubric in use for question `q`'s review — the original (the PDF's) or the proposed one as the
 * reviewer edited it — and how to find a grade's items in it (named by the AI against its proposal).
 */
export function useRubricInUse(q: QuestionModel) {
    const ctx = React.useContext(Context);
    const stage = q.rubricStage;
    if (!stage)
        return {
            lines: [] as RubricLine[],
            infos: [] as ItemInfo[],
            select: (_refs: ItemRef[], adjustment?: number | null) => ({
                selected: new Set<number>(),
                missing: [] as string[],
                score: 0,
                adjustment: adjustment ?? null,
            }),
        };
    const decision = ctx.feedback.rubrics.find((r) => r.question === q.number) ?? null;
    const { items } = rubricInUse(stage, decision);
    const lines: RubricLine[] = items.map((x, k) => ({
        key: k,
        number: k + 1,
        points: x.points,
        description: x.description,
    }));
    /** A grade (rubric items as the AI names them, an adjustment) in the rubric in use: what is selected, what isn't there, the score. */
    const select = (refs: ItemRef[], adjustment?: number | null) => {
        const selected = new Set<number>();
        const missing: string[] = [];
        for (const ref of refs) {
            const proposed = stage.active.find((i) => (typeof ref === "number" ? i.item.id === ref : sameText(i.item.description, String(ref))));
            let k = proposed ? items.findIndex((x) => x.from === proposed.index) : -1;
            if (k < 0) k = items.findIndex((x) => (typeof ref === "number" ? x.id === ref : sameText(x.description, String(ref))));
            if (k >= 0) selected.add(k);
            else missing.push(proposed?.item.description ?? String(ref));
        }
        const total = (q.scoring === "negative" ? q.weight : 0) + [...selected].reduce((sum, k) => sum + items[k].points, 0) + (adjustment ?? 0);
        const score = Math.round(Math.min(q.weight, Math.max(0, total)) * 1e6) / 1e6;
        return { selected, missing, score, adjustment: adjustment ?? null };
    };
    const infos: ItemInfo[] = items.map((x, k) => ({
        key: x.id ?? -(k + 1),
        id: x.id,
        number: k + 1,
        description: x.description,
        points: x.points,
        proposed: x.id === null,
    }));
    return { lines, select, infos };
}

/** A grade, shown in the whole rubric in use (as the grading site shows it). */
export function GradeInRubric({ q, refs, adjustment, compact }: { q: QuestionModel; refs: ItemRef[]; adjustment?: number; compact?: boolean }) {
    const { lines, select } = useRubricInUse(q);
    const s = select(refs, adjustment);
    return <RubricSelection items={lines} selected={s.selected} score={s.score} weight={q.weight} missing={s.missing} adjustment={s.adjustment} compact={compact} />;
}

export function RubricStageView({ q }: { q: QuestionModel }) {
    const ctx = React.useContext(Context);
    const stage = q.rubricStage!;
    // The answers the AI isn't sure belong in their proposed group, the least sure first.
    const unsure = stage.groups
        .flatMap(({ group, members }) => members.filter((m) => m.confidence !== null && m.confidence < DOUBT_THRESHOLD).map((m) => ({ ...m, confidence: m.confidence!, group })))
        .sort((a, b) => a.confidence - b.confidence);
    const decision = ctx.feedback.rubrics.find((r) => r.question === q.number) ?? null;
    // Which rubric is used (the PDF's, or the proposed one), and the proposed one with the reviewer's edits — shown either way.
    const { use, working, items } = rubricInUse(stage, decision);
    // How the question is to be graded: as the reviewer chose, else as the AI proposes.
    const mode: GradingMode | null = decision?.mode ?? stage.mode;
    const stale = decision !== null && decision.fingerprint !== stage.fingerprint;
    const approved = decision?.status === "approved";
    const revision = ctx.model.data.revision;

    type How = { label: string; typing?: boolean; announce?: boolean };
    /** Record the reviewer's choice — which rubric to use, the proposed one as edited, approved or not — as an undoable change. */
    const decide = (
        choice: {
            use: "original" | "proposed";
            working: Items;
            status?: RubricDecision["status"];
            mode?: GradingMode | null;
        },
        how: How,
    ) => {
        const status = choice.status ?? "draft";
        const editedProposal = isEdited(stage, choice.working);
        // The grading style, only if the reviewer chose one (now, or before): else the AI's proposal, as it is when it changes.
        const chosenMode = choice.mode === undefined ? (decision?.mode ?? null) : choice.mode;
        if (choice.use === "proposed" && status === "draft" && !editedProposal && (chosenMode ?? stage.mode) === stage.mode) {
            ctx.setRubric(q.number, null, how);
            return;
        }
        const used = choice.use === "original" ? originalRubric(stage) : choice.working;
        ctx.setRubric(
            q.number,
            {
                question: q.number,
                status,
                revision,
                fingerprint: stage.fingerprint,
                items: used,
                edited: isEdited(stage, used),
                use: choice.use,
                ...(chosenMode ? { mode: chosenMode } : {}),
                ...(choice.use === "original" && editedProposal ? { proposed_items: choice.working } : {}),
            },
            how,
        );
    };
    /** Change the proposed rubric (which is then the one used). */
    const save = (next: Items, how: How) => decide({ use: "proposed", working: next }, how);
    /** Choose how the question is graded. */
    const chooseMode = (m: GradingMode) => decide({ use, working, mode: m }, { label: `Grading style: ${MODE_NAMES[m].toLowerCase()}` });
    const change = (k: number, patch: Partial<Items[number]>) =>
        save(
            working.map((x, j) => (j === k ? { ...x, ...patch } : x)),
            { label: `Edit rubric item ${k + 1}`, typing: true },
        );
    const move = (k: number, by: number) => {
        const next = [...working];
        const [x] = next.splice(k, 1);
        next.splice(Math.max(0, Math.min(next.length, k + by)), 0, x);
        save(next, {
            label: `Move rubric item ${k + 1} ${by < 0 ? "up" : "down"}`,
        });
    };
    const feedbackOn = (pred: (f: Feedback) => boolean) => ctx.feedback.feedback.filter((f) => f.question === q.number && pred(f));
    const key = `rubric:${q.number}`;

    const usingOriginal = use === "original";
    const status =
        approved && !stale
            ? { kind: "ok", text: `✓ Approved (revision ${decision!.revision})` }
            : approved
              ? {
                    kind: "warn",
                    text: "⚠︎ The AI changed its proposal after you approved it",
                }
              : stale
                ? {
                      kind: "warn",
                      text: "⚠︎ The AI changed its proposal after your edits",
                  }
                : decision
                  ? {
                        kind: "draft",
                        text: usingOriginal ? "Keep original rubric" : "Edited by you, not approved yet",
                    }
                  : {
                        kind: "draft",
                        text: !stage.review.provided ? "Proposed by the AI" : proposesChange(stage) ? "The AI proposes a change to your rubric" : "The AI keeps your rubric as it is",
                    };

    return (
        <div className="stage1">
            <section className="framed rubric-panel" aria-label="Rubric">
                <span className="framed-label">Rubric</span>
                <header className="panel-head">
                    <span className="muted">
                        {q.weight} pts · {q.scoring} scoring
                    </span>
                    <span className={`rubric-status ${status.kind}`}>{status.text}</span>
                    <span className="spacer" />
                    <button onClick={() => ctx.setComposing(key)} disabled={ctx.composing === key}>
                        Comment…
                    </button>
                    {approved && !stale ? (
                        <button className="approved" onClick={() => decide({ use, working }, { label: "Withdraw the rubric's approval" })} title="Click to withdraw the approval">
                            ✓ Approved
                        </button>
                    ) : (
                        <button
                            className="primary"
                            disabled={items.some((x) => !x.description.trim())}
                            onClick={() => decide({ use, working, status: "approved" }, { label: "Approve the rubric" })}
                            title={items.some((x) => !x.description.trim()) ? "A rubric item has no description: write one, or remove it" : "The AI's marking is then to follow this rubric"}
                        >
                            Approve rubric
                        </button>
                    )}
                </header>
                <RubricCompare
                    stage={stage}
                    items={working}
                    using={use}
                    useOriginal={() => decide({ use: "original", working }, { label: "Use the original rubric", announce: true })}
                    useProposed={() => decide({ use: "proposed", working }, { label: "Use the proposed rubric", announce: true })}
                    change={change}
                    move={move}
                    save={save}
                />
                <Thread items={feedbackOn((f) => f.on === "rubric")} replies={ctx.model.data.replies} itemName={String} onChange={ctx.changeFeedback} />
                {/* Decisions on borderline cases the AI has since settled (taken off its list): the conversation stays. */}
                <Thread
                    items={feedbackOn((f) => f.on === "borderline" && !stage.borderline.some(({ b }) => b.id === f.borderline))}
                    replies={ctx.model.data.replies}
                    itemName={String}
                    describe={(f) => `on borderline case ${f.borderline} (settled)`}
                    onChange={ctx.changeFeedback}
                />
                {ctx.composing === key && <Composer placeholder="Feedback on the rubric as a whole…" onSubmit={(d) => ctx.addFeedback({ on: "rubric", question: q.number }, d)} onCancel={() => ctx.setComposing(null)} />}
            </section>

            <section className="framed style-panel" aria-label="Grading style">
                <span className="framed-label">Grading style</span>
                <ModeToggle mode={mode} suggested={stage.mode} onChoose={chooseMode} />
                {!stage.mode && <p className="muted">The AI didn't suggest a grading style: choose one.</p>}
                {(mode === "groups" || mode === "groups+comments") && (
                    <div className="framed-body prefixed">
                        <strong className="prefix">Proposed groups:</strong>
                        {stage.groups.length ? (
                            <ul className="group-list">
                                {stage.groups.map(({ group, members }) => (
                                    <li key={group.title}>
                                        <a
                                            className="group-link"
                                            href={`#/q/${encodeURIComponent(q.number)}/rubric/${encodeURIComponent(groupSection(group.title))}`}
                                            onClick={(e) => {
                                                e.preventDefault();
                                                ctx.goToSection(q.number, groupSection(group.title));
                                            }}
                                            title="Group details: all its answers"
                                        >
                                            <span className="muted">({plural(members.length, "submission")})</span>
                                            <GroupScore q={q} group={group} />
                                            <GroupName title={group.title} />
                                            <span className="spacer" />
                                            <GroupReviewed q={q} group={group} />
                                            <span className="go">›</span>
                                        </a>
                                    </li>
                                ))}
                            </ul>
                        ) : (
                            <span className="muted"> none — the AI proposed no groups.</span>
                        )}
                        {/* Comments on groups the AI no longer proposes (renamed, merged, split up): the conversation stays. */}
                        <Thread
                            items={feedbackOn((f) => f.on === "proposed-group" && !stage.groups.some(({ group }) => onGroup(f, q, group)))}
                            replies={ctx.model.data.replies}
                            itemName={String}
                            describe={(f) => `on the group “${f.group}”, which the AI no longer proposes`}
                            onChange={ctx.changeFeedback}
                        />
                    </div>
                )}
                {stage.review.mode?.reasoning && (
                    <div className="framed-body prefixed">
                        <strong className="prefix">Reasoning:</strong> <GsMarkdown text={stage.review.mode.reasoning} />
                    </div>
                )}
                {stage.review.summary && (
                    <div className="framed-body prefixed">
                        <strong className="prefix">Grading Summary:</strong> <GsMarkdown text={stage.review.summary} />
                    </div>
                )}
            </section>

            <QuestionsSummary q={q} />
            <SpotCheckPanel q={q} view="rubric" />

            <details className="section collapsible-section">
                <summary className="stage-heading">Exemplars</summary>
                {items.map((x, k) => (x.from !== undefined && stage.items[x.from] ? <Exemplar key={`${x.from}-${k}`} q={q} number={k + 1} value={x} proposed={stage.items[x.from]} /> : null))}
            </details>

            <details className="section collapsible-section">
                <summary className="stage-heading">Proposed groups</summary>
                {!stage.groups.length && <p className="muted">None proposed.</p>}
                {mode === "individual" && stage.groups.length > 0 && <p className="hint">Not used: the answers are graded individually.</p>}
                <div className={mode === "individual" ? "unused" : ""} title={mode === "individual" ? "Not used: the answers are graded individually" : undefined}>
                    {stage.groups.map(({ group, members }) => (
                        <ProposedGroupCard
                            key={group.title}
                            q={q}
                            group={group}
                            title={group.title}
                            description={group.description}
                            count={members.length}
                            examples={group.examples ?? []}
                            members={members}
                            refs={group.rubric_items ?? []}
                            adjustment={group.adjustment}
                        />
                    ))}
                </div>
            </details>

            <details className="section collapsible-section">
                <summary className="stage-heading">Unsure grading{unsure.length ? ` (${unsure.length})` : ""}</summary>
                {unsure.length ? (
                    // The answers the AI is least sure belong in their group, the least sure first; a click opens the group.
                    <ul className="group-list">
                        {unsure.map(({ submission, confidence, group }) => (
                            <li key={submission}>
                                <a
                                    className="group-link"
                                    href={`#/q/${encodeURIComponent(q.number)}/rubric/${encodeURIComponent(groupSection(group.title))}`}
                                    onClick={(e) => {
                                        e.preventDefault();
                                        ctx.goToSection(q.number, groupSection(group.title));
                                    }}
                                    title="Group details: all its answers"
                                >
                                    <span className="muted">#{q.review?.answers.find((a) => a.submission === submission)?.blinded ?? submission}</span>
                                    <Confidence value={confidence} label="confidence" title="The AI's confidence that this answer belongs in the group" />
                                    <GroupName title={group.title} />
                                    <span className="spacer" />
                                    <span />
                                    <span className="go">›</span>
                                </a>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="muted">None: the AI is at least {Math.round(DOUBT_THRESHOLD * 100)}% sure of every answer's group.</p>
                )}
            </details>
            {stage.problems.length > 0 && (
                <ul className="problems-list">
                    {stage.problems.map((p, k) => (
                        <li key={k} className="warn">
                            {p}
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

/**
 * The rubric: the PDF's (original) beside the one to approve (proposed, edited in place), line for
 * line — each line of the rubric to approve beside the line it came from, then the lines left out
 * (each can be put back). Without a rubric provided, only the proposed one.
 */
function RubricCompare(props: {
    stage: RubricStageModel;
    items: Items;
    /** Which rubric is used: the other one is faded (and, with the original, there are no arrows). */
    using: "original" | "proposed";
    useOriginal: () => void;
    useProposed: () => void;
    change: (k: number, patch: Partial<Items[number]>) => void;
    move: (k: number, by: number) => void;
    save: (items: Items, how: { label: string; announce?: boolean }) => void;
}) {
    const { stage, items, change, move, save } = props;
    const provided = stage.review.provided;
    const included = new Set(items.map((x) => x.from).filter((x) => x !== undefined));
    const leftOut = stage.items.filter((i) => !included.has(i.index));
    // The original's own numbering, for the left column.
    const originalNumber = new Map(stage.items.filter((i) => originalOf(i.item)).map((i, k) => [i.index, k + 1]));
    const proposal = (i: ProposedItemModel) => ({
        id: i.item.id,
        description: i.item.description,
        points: i.item.points,
        from: i.index,
    });
    const original = (i: ProposedItemModel) => ({
        ...originalOf(i.item)!,
        from: i.index,
    });
    const same = (a: { description: string; points: number }, b: { description: string; points: number } | null) => b !== null && sameText(a.description, b.description) && a.points === b.points;

    return (
        <div className={`rubric-compare${provided ? ` two use-${props.using}` : ""}`}>
            <div className="compare-head">
                {provided && (
                    <span className="column-head original-head">
                        Original rubric
                        <button className={`small${props.using === "original" ? " chosen" : ""}`} aria-pressed={props.using === "original"} onClick={props.useOriginal} title="Use the PDF's rubric as it is">
                            Use original
                        </button>
                    </span>
                )}
                {provided && <span />}
                <span className="column-head proposed-head">
                    Proposed rubric
                    <button className={`small${props.using === "proposed" ? " chosen" : ""}`} aria-pressed={props.using === "proposed"} onClick={props.useProposed} title="Use the AI's proposed rubric as it is">
                        Use proposed
                    </button>
                </span>
            </div>
            {items.map((x, k) => {
                const i = x.from !== undefined ? (stage.items[x.from] ?? null) : null;
                const o = i ? originalOf(i.item) : null;
                return (
                    <div key={`${x.from ?? "new"}-${k}`} className={`compare-row${o && same(x, o) ? " same" : ""}${!o ? " no-original-row" : ""}`}>
                        {provided && (o && i ? <OriginalCell number={originalNumber.get(i.index)!} line={o} /> : <div className="gs-item none no-original">not in the original</div>)}
                        {provided && <span className="compare-arrow">{props.using === "original" ? "" : o && same(x, o) ? "=" : "→"}</span>}
                        <GsRubricRow
                            number={k + 1}
                            value={x}
                            proposed={i}
                            provided={provided}
                            first={k === 0}
                            last={k === items.length - 1}
                            onChange={(patch) => change(k, patch)}
                            onMove={(by) => move(k, by)}
                            onRemove={() =>
                                save(
                                    items.filter((_, j) => j !== k),
                                    { label: `Remove rubric item ${k + 1}`, announce: true },
                                )
                            }
                        />
                    </div>
                );
            })}
            {leftOut.map((i) => {
                const o = originalOf(i.item);
                return (
                    <div key={`out-${i.index}`} className="compare-row left-out" title={i.item.rationale ?? undefined}>
                        {provided && (o ? <OriginalCell number={originalNumber.get(i.index)!} line={o} /> : <div className="gs-item none no-original">not in the original</div>)}
                        {provided && <span className="compare-arrow">{props.using === "original" ? "" : "→"}</span>}
                        <div className="gs-item none">
                            <span className="struck">
                                {signed(i.item.points)} <GsMarkdown text={(o ?? i.item).description} />
                            </span>
                            <span className="muted">{i.removed ? "the AI would remove it" : "left out by you"}</span>
                            <button
                                className="quiet small"
                                onClick={() =>
                                    save([...items, o ? original(i) : proposal(i)], {
                                        label: `Put back “${(o ?? i.item).description}”`,
                                    })
                                }
                            >
                                put back
                            </button>
                        </div>
                    </div>
                );
            })}
            <div className="gs-rubric-foot">
                <button
                    className="quiet"
                    onClick={() =>
                        save([...items, { id: null, description: "", points: 0 }], {
                            label: "Add a rubric item",
                        })
                    }
                >
                    + Add a rubric item
                </button>
            </div>
        </div>
    );
}

/** A line of the original rubric, read-only, laid out as the proposed one. */
function OriginalCell({ number, line }: { number: number; line: { description: string; points: number } }) {
    return (
        <div className="gs-item original">
            <span className="gs-key">{number}</span>
            <span className="gs-points">
                <span className="points-value">{signed(line.points)}</span>
                <span>pts</span>
            </span>
            <span className="gs-desc">
                <GsMarkdown text={line.description} />
            </span>
        </div>
    );
}

/**
 * Group Details: every answer of a proposed group, the least sure first — those the AI is less
 * than 80% sure belong outlined in red — each its whole scan, with the AI's annotations if the
 * question is marked too. Opened at the group's address (#/q/1/rubric/group-all-four).
 */
export function GroupDetails({ q, section, onGo, onClose }: { q: QuestionModel; section: string; onGo: (section: string) => void; onClose: () => void }) {
    const groups = q.rubricStage?.groups ?? [];
    const k = groups.findIndex((g) => groupSection(g.group.title) === section);
    const { zoom, reading, settings } = useAnswerView();
    // The answers ticked, and the comment being written: each group's own (cleared on going to another).
    const [selected, setSelected] = React.useState<Set<number>>(new Set());
    const [composing, setComposing] = React.useState(false);
    React.useEffect(() => {
        setSelected(new Set());
        setComposing(false);
    }, [section]);
    const goTo = (j: number) => j >= 0 && j < groups.length && j !== k && onGo(groupSection(groups[j].group.title));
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
    // "N low confidence": to the next of them in turn, all of them blinking.
    const nextDoubtful = React.useRef(0);
    if (k < 0) {
        return (
            <Dialog title="Group details" onClose={onClose}>
                <p className="muted">
                    Question {q.number} has no proposed group “{section.replace(/^group-/, "")}”.
                </p>
            </Dialog>
        );
    }
    const titleOf = (j: number) => groups[j]?.group.title;
    const { group, members } = groups[k];
    const doubtful = members.filter((m) => m.confidence !== null && m.confidence < DOUBT_THRESHOLD).length;
    const showDoubtful = (from: HTMLElement) => {
        const all = [...(from.closest("dialog")?.querySelectorAll(".group-members .group-member.doubtful") ?? [])];
        if (!all.length) return;
        const to = all[nextDoubtful.current++ % all.length];
        flash(to, all);
    };
    // What to do with its answers: above them, left of the settings.
    // Top left: whether it is reviewed; under that, how many answers it has and how many the AI is of low confidence in.
    const toolbar = (
        <div className="group-details-bar">
            <GroupReviewed q={q} group={group} toggle />
            <div className="group-details-counts">
                <span className="muted">{plural(members.length, "submission")}</span>
                {doubtful > 0 && (
                    <button
                        className="tag bad tag-button"
                        onClick={(e) => showDoubtful(e.currentTarget)}
                        title={
                            doubtful > 1
                                ? `There are ${doubtful} submissions for which the marking is of low confidence. Please review/give feedback on these.`
                                : "There is 1 submission for which the marking is of low confidence. Please review/give feedback on this."
                        }
                    >
                        {doubtful} low confidence
                    </button>
                )}
            </div>
        </div>
    );
    return (
        <Dialog
            title={
                <>
                    Group <GroupName title={group.title} />
                </>
            }
            head={
                group.description && (
                    <div className="group-description">
                        <GsMarkdown text={group.description} />
                    </div>
                )
            }
            actions={
                <div className="group-nav">
                    <button onClick={() => goTo(k - 1)} disabled={k === 0} title={k > 0 ? `“${titleOf(k - 1)}” (←)` : undefined}>
                        ‹ Previous group
                    </button>
                    <span className="muted">
                        {k + 1} of {groups.length}
                    </span>
                    <button onClick={() => goTo(k + 1)} disabled={k === groups.length - 1} title={k < groups.length - 1 ? `“${titleOf(k + 1)}” (→)` : undefined}>
                        Next group ›
                    </button>
                </div>
            }
            onClose={onClose}
            wide
            tall
        >
            <GroupBody
                key={section}
                q={q}
                found={groups[k]}
                zoom={zoom}
                reading={reading}
                settings={settings}
                toolbar={toolbar}
                selected={selected}
                setSelected={setSelected}
                composing={composing}
                setComposing={setComposing}
            />
        </Dialog>
    );
}

/** One group's details: its grade, the comments on it, and its answers. */
function GroupBody({
    q,
    found,
    zoom,
    reading,
    settings,
    toolbar,
    selected,
    setSelected,
    composing,
    setComposing,
}: {
    q: QuestionModel;
    found: NonNullable<QuestionModel["rubricStage"]>["groups"][number];
    zoom: number;
    reading: ReadingMode;
    settings: React.ReactNode;
    toolbar: React.ReactNode;
    selected: Set<number>;
    setSelected: React.Dispatch<React.SetStateAction<Set<number>>>;
    composing: boolean;
    setComposing: (on: boolean) => void;
}) {
    const ctx = React.useContext(Context);
    const { group, members } = found;
    const sorted = [...members].sort((a, b) => (a.confidence ?? 2) - (b.confidence ?? 2));
    const blinded = (s: number) => q.review?.answers.find((a) => a.submission === s)?.blinded ?? s;
    const thread = ctx.feedback.feedback.filter((f) => onGroup(f, q, group));
    return (
        <div className="group-body">
            <div className="group-details-top">
                <div className="group-details-main">
                    {toolbar}
                    {/* The comments on the group, and the one being written: under its status, beside the rubric (in view). */}
                    {(thread.length > 0 || composing) && (
                        <div className="group-details-comments">
                            <Thread items={thread} replies={ctx.model.data.replies} itemName={String} describe={(f) => describeGroupComment(f, group, blinded)} onChange={ctx.changeFeedback} />
                            {composing && (
                                <Composer
                                    placeholder={
                                        selected.size
                                            ? `About ${plural(selected.size, "answer")} (${[...selected].map((s) => `#${blinded(s)}`).join(", ")}): e.g. “These don't belong in the group. Rethink how you group them.”`
                                            : `Feedback on the proposed group “${group.title}”…`
                                    }
                                    onSubmit={(d) => {
                                        ctx.addFeedback(
                                            {
                                                on: "proposed-group",
                                                question: q.number,
                                                group: group.title,
                                                ...(selected.size ? { submissions: [...selected] } : {}),
                                            },
                                            d,
                                        );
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
                    <GradeInRubric q={q} refs={group.rubric_items ?? []} adjustment={group.adjustment} compact />
                </div>
            </div>
            <SelectRow ids={members.map((m) => m.submission)} selected={selected} setSelected={setSelected} composing={composing} onComment={() => setComposing(true)} />
            <AnswerCards
                q={q}
                zoom={zoom}
                reading={reading}
                selected={selected}
                setSelected={setSelected}
                answers={sorted.map(({ submission, confidence }) => {
                    const marked = q.answers.find((a) => a.submission === submission);
                    return {
                        submission,
                        low: confidence !== null && confidence < DOUBT_THRESHOLD,
                        annotations: marked?.annotations ?? [],
                        footer: (
                            <>
                                {confidence !== null && <Confidence value={confidence} label="confidence" title="The AI's confidence that this answer belongs in the group" />}
                                {marked?.annotations.length ? <span className="muted">{plural(marked.annotations.length, "annotation")}</span> : null}
                            </>
                        ),
                    };
                })}
            />
        </div>
    );
}

/** Whether `f` is a comment on proposed group `group`: on its title, or a title it had before. */
function onGroup(f: Feedback, q: QuestionModel, group: ProposedGroup): boolean {
    return f.on === "proposed-group" && f.question === q.number && f.group !== undefined && (f.group === group.title || (group.previous_titles ?? []).includes(f.group));
}

/** What a comment on a group is about, in words: the title it had then, if another, and the answers it names. */
function describeGroupComment(f: Feedback, group: ProposedGroup, blinded: (s: number) => number | string): string | null {
    return [f.group !== group.title ? `made when it was “${f.group}”` : null, describeSome(f, blinded)].filter(Boolean).join(" · ") || null;
}

/** What a comment on several answers is about, in words ("on 3 answers: #5, #9, #13"). */
function describeSome(f: Feedback, blinded: (s: number) => number | string): string | null {
    return f.submissions?.length ? `on ${plural(f.submissions.length, "answer")}: ${f.submissions.map((s) => `#${blinded(s)}`).join(", ")}` : null;
}

/** The score a proposed group's answers get, by the rubric in use. */
function GroupScore({ q, group }: { q: QuestionModel; group: ProposedGroup }) {
    const { select } = useRubricInUse(q);
    const s = select(group.rubric_items ?? [], group.adjustment);
    return (
        <span className="group-score" title={s.missing.length ? `Also names ${s.missing.map((m) => `“${m}”`).join(", ")}, not in the rubric in use` : "The score its answers get, by the rubric in use"}>
            <strong>{s.score}</strong> / {q.weight} pts{s.missing.length ? " ?" : ""}
        </span>
    );
}

/** Whether a proposed group is reviewed: a toggle (`toggle`: in its details), else just the status. Its key, and what was seen: the group as the AI proposes it. */
function GroupReviewed({ q, group, toggle }: { q: QuestionModel; group: ProposedGroup; toggle?: boolean }) {
    const ctx = React.useContext(Context);
    const key = `${q.number}/group/${group.title}`;
    const fp = fingerprint(JSON.stringify(group));
    const state = ctx.reviewedState(key, fp);
    const seen = state === "changed" ? ctx.reviewedSeen(key) : undefined;
    const itemName = (ref: number | string) => {
        const i = (q.rubricStage?.items ?? []).find((x) => (typeof ref === "number" ? x.item.id === ref : sameText(x.item.description, ref)));
        return i ? `${signed(i.item.points)} “${i.item.description.replace(/\s+/g, " ").trim().slice(0, 80)}”` : `“${ref}”`;
    };
    return (
        <ReviewedToggle
            state={state}
            changes={state === "changed" ? changeLines(seen ? groupChanges(seen, group, itemName) : null) : undefined}
            onToggle={
                !toggle
                    ? undefined
                    : () =>
                          ctx.setReviewed(key, fp, state !== "yes", `${state === "yes" ? "Mark as not reviewed" : "Mark as reviewed"}: the group “${group.title}” (question ${q.number})`, {
                              question: q.number,
                              view: "rubric",
                          }, group)
            }
        />
    );
}

/** A proposed group's part of the rubric view, as the address names it ("group-all-four"). */
export const groupSection = (title: string) =>
    `group-${title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")}`;

/** The grading style: a three-way toggle, with the AI's suggestion marked under its option. */
function ModeToggle({ mode, suggested, onChoose }: { mode: GradingMode | null; suggested: GradingMode | null; onChoose: (m: GradingMode) => void }) {
    const hints: Record<GradingMode, string> = {
        groups: "Every answer in a group; one grade and one comment per group, none for single answers",
        "groups+comments": "Every answer in a group with one grade; each answer may have comments of its own",
        individual: "No groups: each answer graded by itself",
    };
    return (
        <div className="mode-toggle">
            <span className="three-way" role="radiogroup" aria-label="Grading style">
                {GRADING_MODES.map((m) => (
                    <span key={m} className="option">
                        <button role="radio" aria-checked={mode === m} className={mode === m ? "chosen" : ""} onClick={() => mode !== m && onChoose(m)} title={hints[m]}>
                            {MODE_NAMES[m]}
                        </button>
                        <span className="suggested">{suggested === m ? "▲ AI Suggested ▲" : ""}</span>
                    </span>
                ))}
            </span>
        </div>
    );
}

/**
 * An item's points, typed: what is typed is kept as it is while it isn't a number yet ("-", "", "1."),
 * and saved once it is one; leaving the field puts back the points saved.
 */
/** Points as typed: "+1", "−1" (as shown) and "-1" alike. */
const parsePoints = (t: string) => (t.trim() === "" ? NaN : Number(t.replace("−", "-")));

function PointsInput({ value, onChange }: { value: number; onChange: (points: number) => void }) {
    // Shown signed, as the original rubric's points are (+1, −1, 0).
    const [text, setText] = React.useState(signed(value));
    // The points changed from elsewhere (undo, Use original): shown, unless they are what is typed.
    React.useEffect(() => setText((t) => (parsePoints(t) === value ? t : signed(value))), [value]);
    return (
        <input
            type="text"
            inputMode="decimal"
            value={text}
            onChange={(e) => {
                setText(e.target.value);
                const n = parsePoints(e.target.value);
                if (Number.isFinite(n)) onChange(n);
            }}
            onBlur={() => setText(signed(value))}
            aria-label="Points"
            data-app-undo
        />
    );
}

/** A rubric item laid out as the grading site's rubric shows it — its number, its points, its description — edited in place. */
function GsRubricRow(props: {
    number: number;
    value: Items[number];
    proposed: ProposedItemModel | null;
    /** Whether the AI assessed a provided rubric (so "new" and "changed" mean something). */
    provided: boolean;
    first: boolean;
    last: boolean;
    onChange: (patch: Partial<Items[number]>) => void;
    onMove: (by: number) => void;
    onRemove: () => void;
}) {
    const { value, proposed } = props;
    const p = proposed?.item ?? null;
    const edited = p !== null && (p.description !== value.description || p.points !== value.points);
    const o = p ? originalOf(p) : null;
    const asOriginal = o !== null && o.description === value.description && o.points === value.points;
    return (
        <div className={`gs-item${edited && !asOriginal ? " edited" : ""}${!p ? " added" : ""}`}>
            <span className="gs-key">{props.number}</span>
            <label className="gs-points" title="Points: the change to the score">
                <PointsInput value={value.points} onChange={(points) => props.onChange({ points })} />
                <span>pts</span>
            </label>
            <div className="gs-desc">
                <EditableMarkdown value={value.description} placeholder="What earns (or loses) these points" onChange={(description) => props.onChange({ description })} />
                {(!p || (edited && !asOriginal)) && (
                    <span className="gs-tags">
                        {!p && <span className="tag info">added by you</span>}
                        {p && edited && !asOriginal && (
                            <span className="tag info" title={`The AI proposed: ${signed(p.points)} ${p.description}`}>
                                edited
                            </span>
                        )}
                    </span>
                )}
            </div>
            <span className="gs-tools">
                <button className="quiet small" disabled={props.first} onClick={() => props.onMove(-1)} title="Move up">
                    ↑
                </button>
                <button className="quiet small" disabled={props.last} onClick={() => props.onMove(1)} title="Move down">
                    ↓
                </button>
                <button className="quiet small" onClick={props.onRemove} title="Remove from the rubric">
                    ✕
                </button>
            </span>
        </div>
    );
}

/** A rubric item's exemplars, the item as the reviewer settled it: why the AI has it, and answers that show when it applies; with feedback on it. */
function Exemplar({ q, number, value, proposed }: { q: QuestionModel; number: number; value: Items[number]; proposed: ProposedItemModel }) {
    const ctx = React.useContext(Context);
    const p = proposed.item;
    const key = `rubric-item:${q.number}:${proposed.index}`;
    const thread = ctx.feedback.feedback.filter((f) => f.question === q.number && f.on === "rubric-item" && f.item?.index === proposed.index);
    return (
        <article className="exemplar">
            <header className="exemplar-head">
                <span className="gs-key">{number}</span>
                <strong className="item-points">{signed(value.points)}</strong>
                <span className="exemplar-title">
                    <GsMarkdown text={value.description || "(no description)"} />
                </span>
                <span className="spacer" />
                <button className="quiet small" onClick={() => ctx.setComposing(key)} disabled={ctx.composing === key}>
                    ✎︎ Comment
                </button>
            </header>
            {p.rationale && (
                <div className="rationale">
                    <GsMarkdown text={p.rationale} />
                </div>
            )}
            {(p.examples?.length ?? 0) > 0 ? (
                <div className="snippets">
                    {p.examples!.map((s, k) => (
                        <SnippetView key={k} q={q} s={s} reading />
                    ))}
                </div>
            ) : (
                <p className="muted">No examples.</p>
            )}
            <Thread items={thread} replies={ctx.model.data.replies} itemName={String} onChange={ctx.changeFeedback} />
            {ctx.composing === key && (
                <Composer
                    placeholder="Feedback on this item…"
                    onSubmit={(d) =>
                        ctx.addFeedback(
                            {
                                on: "rubric-item",
                                question: q.number,
                                item: { index: proposed.index, description: p.description },
                            },
                            d,
                        )
                    }
                    onCancel={() => ctx.setComposing(null)}
                />
            )}
        </article>
    );
}

function AutoTextarea({
    value,
    onChange,
    placeholder,
    autoFocus,
    onBlur,
    onEscape,
}: {
    value: string;
    onChange: (v: string) => void;
    placeholder?: string;
    autoFocus?: boolean;
    onBlur?: () => void;
    onEscape?: () => void;
}) {
    const ref = React.useRef<HTMLTextAreaElement>(null);
    React.useLayoutEffect(() => {
        const el = ref.current;
        if (el) {
            el.style.height = "auto";
            el.style.height = `${el.scrollHeight + 2}px`;
        }
    }, [value]);
    React.useEffect(() => {
        const el = ref.current;
        if (autoFocus && el) {
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
        }
    }, [autoFocus]);
    return (
        <textarea
            ref={ref}
            rows={1}
            value={value}
            placeholder={placeholder}
            onChange={(e) => onChange(e.target.value)}
            onBlur={onBlur}
            onKeyDown={(e) => {
                if (e.key === "Escape" && onEscape) {
                    e.preventDefault();
                    onEscape();
                }
            }}
            data-app-undo
        />
    );
}

/**
 * Markdown with math, shown typeset; a click (or Tab to it) turns it into its source, to edit,
 * and leaving it (or Escape) shows it typeset again. Empty, it starts as the box to type in.
 */
function EditableMarkdown({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
    const [editing, setEditing] = React.useState(() => !value.trim());
    // Switching between the two eases the height from the one to the other (and the new one fades in).
    const box = React.useRef<HTMLDivElement>(null);
    const from = React.useRef<number | null>(null);
    const toggle = (on: boolean) => {
        from.current = box.current?.offsetHeight ?? null;
        setEditing(on);
    };
    React.useLayoutEffect(() => {
        const el = box.current;
        const start = from.current;
        from.current = null;
        if (!el || start === null || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const end = el.offsetHeight;
        if (Math.abs(end - start) < 2) return;
        el.style.height = `${start}px`;
        el.style.overflow = "hidden";
        el.getBoundingClientRect(); // the start height, laid out, before the transition
        el.style.transition = "height 0.18s ease";
        el.style.height = `${end}px`;
        const done = () => {
            el.style.height = el.style.overflow = el.style.transition = "";
            el.removeEventListener("transitionend", done);
        };
        el.addEventListener("transitionend", done);
        const t = setTimeout(done, 300);
        return () => clearTimeout(t);
    }, [editing]);
    return (
        <div ref={box} className="md-editable">
            {editing ? (
                <AutoTextarea value={value} onChange={onChange} placeholder={placeholder} autoFocus onBlur={() => value.trim() && toggle(false)} onEscape={() => (document.activeElement as HTMLElement | null)?.blur()} />
            ) : (
                <div className="md-view" role="button" tabIndex={0} title="Click to edit" onClick={() => toggle(true)} onFocus={() => toggle(true)}>
                    <GsMarkdown text={value} />
                </div>
            )}
        </div>
    );
}

export function BorderlineCard({ q, b, suggestion, items, onDecided }: { q: QuestionModel; b: RubricStageModel["borderline"][number]["b"]; suggestion: ProposedGrade | null; items: ItemInfo[]; onDecided?: () => void }) {
    const ctx = React.useContext(Context);
    const key = `borderline:${q.number}:${b.id}`;
    const thread = ctx.feedback.feedback.filter((f) => f.question === q.number && f.on === "borderline" && f.borderline === b.id);
    const blinded = (s: number) => q.review?.answers.find((a) => a.submission === s)?.blinded ?? s;
    const decided = thread.some((f) => f.proposed_grade && f.status === "open") || thread.some((f) => f.status === "resolved");
    const target = {
        on: "borderline" as const,
        question: q.number,
        submission: b.submission,
        borderline: b.id,
    };
    // The suggestion, as the composer's starting grade.
    const current = suggestion
        ? {
              items: items.filter((i) => suggestion.items.some((s) => (s.item.id !== null ? s.item.id === i.id : s.item.description === i.description))),
              unknown: [],
              adjustment: suggestion.adjustment,
              comment: null,
              confidence: null,
          }
        : null;
    return (
        <div className={`borderline-card${decided ? " decided" : ""}`}>
            <div className="borderline-head">
                <strong>{b.id}</strong> Submission {blinded(b.submission)}
                {b.similar?.length ? <span className="muted"> · also like it: {b.similar.map(blinded).join(", ")}</span> : null}
            </div>
            <GsMarkdown text={b.issue} />
            {/* The answer beside the grade the AI would give it, in the whole rubric (stacked when there isn't room). */}
            <div className="borderline-row">
                <SnippetView q={q} s={b} wide bare zoom urgent reading />
                {suggestion && (
                    <div className="suggestion">
                        <span className="label">The AI would give</span>
                        <GradeInRubric q={q} refs={b.suggestion!.rubric_items ?? []} adjustment={b.suggestion!.adjustment} compact />
                    </div>
                )}
            </div>
            <div className="borderline-info">
                {b.reasoning && (
                    <div className="rationale">
                        <GsMarkdown text={b.reasoning} />
                    </div>
                )}
                <Thread items={thread} replies={ctx.model.data.replies} itemName={(r) => String(items.find((i) => i.id === r || i.description === r)?.description ?? r)} onChange={ctx.changeFeedback} />
                {ctx.composing === key ? (
                    <Composer
                        placeholder="Why, or what should happen (optional if you pick items)…"
                        items={items}
                        current={current}
                        onSubmit={(d) => {
                            ctx.addFeedback(target, d);
                            onDecided?.();
                        }}
                        onCancel={() => ctx.setComposing(null)}
                    />
                ) : (
                    <div className="buttons">
                        {b.suggestion && (
                            <button
                                onClick={() => {
                                    ctx.addFeedback(target, {
                                        text: "Agreed.",
                                        proposed_grade: b.suggestion!,
                                    });
                                    onDecided?.();
                                }}
                                title="Settle it as the AI suggests"
                            >
                                Agree with the AI
                            </button>
                        )}
                        <button onClick={() => ctx.setComposing(key)}>Decide…</button>
                    </div>
                )}
            </div>
        </div>
    );
}

/** A group's stack, for its card: its examples first, then its other answers (as the examples show them: the same part), a few. */
function deckOf(examples: Snippet[], members: { submission: number }[], size = 5): Snippet[] {
    const box = examples[0]?.box;
    const region = examples[0]?.region;
    const out: Snippet[] = examples.map((e) => ({
        submission: e.submission,
        region: e.region,
        box: e.box,
    }));
    for (const m of members) {
        if (out.length >= size) break;
        if (!out.some((x) => x.submission === m.submission)) out.push({ submission: m.submission, region, box });
    }
    return out.slice(0, size);
}

function ProposedGroupCard(props: {
    q: QuestionModel;
    group: ProposedGroup;
    title: string;
    description?: string;
    count: number;
    examples: Snippet[];
    members: { submission: number }[];
    refs: ItemRef[];
    adjustment?: number;
}) {
    const ctx = React.useContext(Context);
    const details = () => ctx.goToSection(props.q.number, groupSection(props.title));
    const key = `proposed-group:${props.q.number}:${props.title}`;
    const thread = ctx.feedback.feedback.filter((f) => onGroup(f, props.q, props.group));
    return (
        <div className="proposed-group" id={`section-${props.q.number}-${groupSection(props.title)}`}>
            <div className="group-head">
                <h4>
                    <a href={`#/q/${encodeURIComponent(props.q.number)}/rubric/${encodeURIComponent(groupSection(props.title))}`} onClick={(e) => (e.preventDefault(), details())} title="Group details: all its answers">
                        <GroupName title={props.title} />
                    </a>
                </h4>
                <span className="muted">{plural(props.count, "answer")}</span>
                <span className="spacer" />
                <GroupReviewed q={props.q} group={props.group} />
                <button className="quiet small" onClick={details}>
                    Show all {props.count}…
                </button>
                <button className="small" onClick={() => ctx.setComposing(key)} disabled={ctx.composing === key}>
                    Comment…
                </button>
            </div>
            {props.description && <GsMarkdown text={props.description} />}
            {/* Its examples beside the grade its answers get, in the whole rubric (stacked when there isn't room). */}
            <div className="group-row">
                <div className="group-deck" role="button" tabIndex={0} onClick={details} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), details())} title={`Show all ${props.count}`}>
                    {deckOf(props.examples, props.members, 8).map((s) => (
                        <SnippetView key={s.submission} q={props.q} s={s} bare height={104} reading />
                    ))}
                </div>
                <div className="group-rubric">
                    <GradeInRubric q={props.q} refs={props.refs} adjustment={props.adjustment} compact />
                </div>
            </div>
            <Thread
                items={thread}
                replies={ctx.model.data.replies}
                itemName={String}
                describe={(f) => describeGroupComment(f, props.group, (sub) => props.q.review?.answers.find((x) => x.submission === sub)?.blinded ?? sub)}
                onChange={ctx.changeFeedback}
            />
            {ctx.composing === key && (
                <Composer
                    placeholder={`Feedback on the proposed group “${props.title}”…`}
                    onSubmit={(d) =>
                        ctx.addFeedback(
                            {
                                on: "proposed-group",
                                question: props.q.number,
                                group: props.title,
                            },
                            d,
                        )
                    }
                    onCancel={() => ctx.setComposing(null)}
                />
            )}
        </div>
    );
}

/**
 * Part of an answer (a box in its region, or all of it), drawn when it comes into view.
 * `bare`: no caption. `zoom`: a click shows the whole page (by default when it has a caption; off
 * when what it is in takes the click). `reading`: with the text the AI extracted from it, over the
 * writing where it placed it (else under the scan, but not under a thumbnail: `height`).
 */
export function SnippetView({
    q,
    s,
    wide,
    bare,
    zoom = !bare,
    urgent,
    height,
    reading,
}: {
    q: QuestionModel;
    s: Snippet;
    wide?: boolean;
    bare?: boolean;
    zoom?: boolean;
    urgent?: boolean;
    height?: number;
    reading?: boolean;
}) {
    const ctx = React.useContext(Context);
    const answer: ReviewAnswer | undefined = q.review?.answers.find((a) => a.submission === s.submission);
    const where = answer?.where?.[s.region ?? 0];
    const holder = React.useRef<HTMLDivElement>(null);
    const [visible, setVisible] = React.useState(false);
    const [crop, setCrop] = React.useState<RegionCrop | null>(null);
    const overlaySizes = useOverlaySizes();
    const placed = reading ? (placedPieces(answer)?.pieces ?? []).filter((p) => (p.region ?? 0) === (s.region ?? 0)) : [];
    const said = reading && answer?.transcription?.verbatim?.trim() ? answer.transcription.verbatim : null;
    React.useEffect(() => {
        const el = holder.current;
        if (!el) return;
        const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setVisible(true), {
            root: el.closest(".group-members, .dialog-body, main"),
            rootMargin: "600px",
        });
        observer.observe(el);
        return () => observer.disconnect();
        // (Set up once the figure is drawn: not while the answer has no place in the PDF.)
    }, [!!where]);
    React.useEffect(() => {
        if (!ctx.pdf || !visible || !where || where.pdf_page > ctx.pdf.pages) return;
        let live = true;
        // The same size as the marking stage's, so the page is rendered once for both.
        const pixels = Math.min(1800, Math.round(720 * Math.max(1.5, window.devicePixelRatio || 1)));
        renderCrop(ctx.pdf, where.pdf_page, where, pixels, urgent).then(
            (c) => live && setCrop(c),
            () => undefined,
        );
        return () => {
            live = false;
        };
    }, [ctx.pdf, visible, where]);
    const caption = (
        <figcaption>
            Submission {answer?.blinded ?? s.submission}
            {s.note && (
                <>
                    {" "}
                    — <GsMarkdown text={s.note} />
                </>
            )}
        </figcaption>
    );
    if (!where) {
        return (
            <figure className={`snippet${wide ? " wide" : ""}`}>
                <div className="scan-placeholder">No place in the PDF for submission {s.submission}.</div>
                {caption}
            </figure>
        );
    }
    // What is shown: the box (or the region) and a little round it — its shape known before it is drawn.
    const page = crop?.page ?? ctx.pdf?.pageSize ?? null;
    let view: string | null = null;
    let aspect: number | null = null;
    /** The AI's box, outlined, when the view is widened round it. */
    let outline: { x: number; y: number; w: number; h: number } | null = null;
    let geometry: { px: (f: number) => number; py: (f: number) => number; fs: number } | null = null;
    if (page) {
        const r = regionBounds(where, page);
        geometry = { px: (f) => r.left + f * r.width, py: (f) => r.top + f * r.height, fs: page.width / 62 };
        const [l, t, rt, b] = s.box ?? [0, 0, 1, 1];
        const bx = r.left + l * r.width;
        const by = r.top + t * r.height;
        const bw = (rt - l) * r.width;
        const bh = (b - t) * r.height;
        // A small box isn't blown up: the view is widened round it (to half the region's width and
        // height at least, within the region and its margin), and the box outlined in it.
        let [x, y, w, h] = [bx, by, bw, bh];
        if (s.box) {
            const minW = Math.min(r.width + 2 * r.m, Math.max(bw, r.width * 0.5));
            const minH = Math.min(r.height + 2 * r.m, Math.max(bh, r.height * 0.5));
            if (minW > bw * 1.15 || minH > bh * 1.15) {
                const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
                w = Math.max(bw, minW);
                h = Math.max(bh, minH);
                x = clamp(bx + bw / 2 - w / 2, r.left - r.m, r.left + r.width + r.m - w);
                y = clamp(by + bh / 2 - h / 2, r.top - r.m, r.top + r.height + r.m - h);
                outline = { x: bx, y: by, w: bw, h: bh };
            }
        }
        const m = s.box ? Math.max(w, h) * 0.04 : r.m;
        view = `${x - m} ${y - m} ${w + 2 * m} ${h + 2 * m}`;
        aspect = (w + 2 * m) / (h + 2 * m);
    }
    return (
        <figure
            ref={holder}
            className={`snippet${wide ? " wide" : ""}${bare ? " bare" : ""}${height ? " thumb" : ""}`}
            // A thumbnail: this tall, as wide as its shape needs.
            style={height ? { width: Math.round((aspect ?? 2) * height), maxWidth: "100%" } : undefined}
        >
            {crop && view ? (
                <svg
                    viewBox={view}
                    role="img"
                    aria-label={`Part of submission ${answer?.blinded ?? s.submission}'s answer`}
                    className={zoom ? "zooms" : undefined}
                    onClick={zoom ? () => ctx.showPage(where.pdf_page, where) : undefined}
                >
                    {zoom && <title>Show the whole page</title>}
                    <image href={crop.url} x={crop.x} y={crop.y} width={crop.width} height={crop.height} preserveAspectRatio="none" />
                    {outline && (
                        <rect
                            x={outline.x}
                            y={outline.y}
                            width={outline.w}
                            height={outline.h}
                            fill="rgba(37, 99, 235, 0.06)"
                            stroke="#2563eb"
                            strokeWidth={Math.max(outline.w, outline.h) * 0.015}
                            rx={Math.max(outline.w, outline.h) * 0.03}
                        />
                    )}
                    {geometry && placed.length > 0 && <ReadingOverlay pieces={placed} {...geometry} sizes={overlaySizes} />}
                </svg>
            ) : (
                <div className={`scan-placeholder small${aspect ? " shaped" : ""}`} style={aspect ? { aspectRatio: aspect } : undefined}>
                    {ctx.pdf ? "Drawing…" : "Open the PDF to see it."}
                </div>
            )}
            {said && !placed.length && !height && (
                // Not placed on the scan: under it, drawn as it would be on it.
                <div className="page-unplaced snippet-unplaced" title="The extracted text: the AI didn't say where on the scan each piece is">
                    <div className="transcribed">
                        <Transcribed text={said} />
                    </div>
                </div>
            )}
            {!bare && caption}
        </figure>
    );
}
