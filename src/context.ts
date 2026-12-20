/** What the page's parts share: the grading, the reviewer's feedback, and what changes them. */
import React from "react";
import type { Draft } from "./components";
import type { Feedback, FeedbackFile, ProposedGroup, RubricDecision } from "./formats";
import type { AnswerModel, Model } from "./model";
import type { OpenPdf, Template } from "./pdf";

export type Status = "none" | "approved" | "changed";

export interface Ctx {
    model: Model;
    feedback: FeedbackFile;
    pdf: OpenPdf | null;
    /** The blank exam attached to the PDF, if any. */
    template: Template | null;
    status: (a: AnswerModel) => Status;
    changed: Set<string>;
    /** How answer `a`'s grading changed: since the reviewer approved it (null: not known, an approval from before the page kept what was seen), or since the page opened (or changes were marked seen). */
    changesOf: (a: AnswerModel, since: "approved" | "opened") => string[] | null;
    focused: string | null;
    setFocused: (k: string) => void;
    approve: (as: AnswerModel[], on: boolean) => void;
    addFeedback: (target: Omit<Feedback, "id" | "created" | "revision" | "status" | "text" | "followups">, d: Draft) => void;
    changeFeedback: (id: string, change: (f: Feedback) => Feedback | null) => void;
    /**
     * Set (or, with null, drop) the reviewer's rubric for question `question`, as an undoable change
     * described by `how.label` ("Use the original rubric"). `typing`: one keystroke of an edit,
     * undone with the rest of it; `announce`: say so, with Undo.
     */
    setRubric: (question: string, decision: RubricDecision | null, how: { label: string; typing?: boolean; announce?: boolean }) => void;
    showPage: (page: number, rect: { x1: number; x2: number; y1: number; y2: number } | null) => void;
    /** Whether feedback given in the dialog open now (a group's details, the questions for you, a spot check) goes to the agent at once. */
    sendsAtOnce: boolean;
    /** Whether the reviewer marked `key` as reviewed: as it is now (`fingerprint`), or before it changed. */
    reviewedState: (key: string, fingerprint: string) => "yes" | "changed" | "no";
    /** What the reviewer saw of `key` when they marked it reviewed (undefined: not known). */
    reviewedSeen: (key: string) => ProposedGroup | undefined;
    /** Mark `key` reviewed (or not), as an undoable change described by `label`. */
    setReviewed: (key: string, fingerprint: string, on: boolean, label: string, at?: { question: string; view?: "rubric" | "marking" }, seen?: ProposedGroup) => void;
    /** Go to a part of question `question`'s rubric view (`section`, e.g. "group-all-four") as a link does: a new history entry. */
    goToSection: (question: string, section: string) => void;
    composing: string | null;
    setComposing: (k: string | null) => void;
}

export const Context = React.createContext<Ctx>(null!);
