/**
 * Undo and redo for the page: a value (the reviewer's feedback) whose changes are recorded, each
 * with what it was in words and where it happened, so that any of them can be undone — and redone —
 * from anywhere on the page, in order.
 *
 * - `change(update, how)` records a change. Changes with the same `how.key` less than a second
 *   apart (keystrokes in a field) are one change.
 * - `replace(update)` changes the value without recording it (what the page does by itself: noting
 *   when the feedback was sent, restoring it on load).
 * - `undo()` and `redo()` step back and forth, and return the change, so the page can show where it
 *   was. `keep` carries over what undoing shouldn't touch (when the feedback was sent, say).
 */
import React from "react";

export interface Change<T> {
    before: T;
    after: T;
    /** What the change was, in words: "Approve the rubric (question 1)". */
    label: string;
    /** Where it happened, to go back there on undo. */
    at?: { question: string; view?: "rubric" | "marking"; submission?: number };
    /** Changes with the same key less than a second apart are one. */
    key?: string;
    time: number;
}

export type How = Pick<Change<unknown>, "label" | "at" | "key">;

const LIMIT = 200;
const RUN = 1000;

export function useUndoable<T>(initial: () => T, keep: (current: T, restored: T) => T = (_c, r) => r) {
    const [state, setState] = React.useState<T>(initial);
    const value = React.useRef(state);
    const past = React.useRef<Change<T>[]>([]);
    const future = React.useRef<Change<T>[]>([]);
    // The history is kept in refs (read by key handlers, never stale); this re-renders when it changes.
    const [, setVersion] = React.useState(0);
    const touched = () => setVersion((v) => v + 1);

    const set = (next: T) => {
        value.current = next;
        setState(next);
    };

    const change = React.useCallback((update: (current: T) => T, how: How) => {
        const before = value.current;
        const after = update(before);
        if (after === before || JSON.stringify(after) === JSON.stringify(before)) return;
        set(after);
        const last = past.current[past.current.length - 1];
        const now = Date.now();
        if (how.key && last && last.key === how.key && now - last.time < RUN) {
            past.current = [...past.current.slice(0, -1), { ...last, after, time: now }];
        } else {
            past.current = [...past.current, { before, after, ...how, time: now }].slice(-LIMIT);
        }
        future.current = [];
        touched();
    }, []);

    const replace = React.useCallback((update: (current: T) => T) => set(update(value.current)), []);

    const undo = React.useCallback((): Change<T> | null => {
        const last = past.current[past.current.length - 1];
        if (!last) return null;
        set(keep(value.current, last.before));
        past.current = past.current.slice(0, -1);
        future.current = [...future.current, last];
        touched();
        return last;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const redo = React.useCallback((): Change<T> | null => {
        const next = future.current[future.current.length - 1];
        if (!next) return null;
        set(keep(value.current, next.after));
        future.current = future.current.slice(0, -1);
        past.current = [...past.current, { ...next, time: 0 }];
        touched();
        return next;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /** Forget the history (a new review loaded, say). */
    const forget = React.useCallback(() => {
        past.current = [];
        future.current = [];
        touched();
    }, []);

    return {
        state,
        change,
        replace,
        undo,
        redo,
        forget,
        /** The change Undo would undo, and the one Redo would redo. */
        nextUndo: past.current[past.current.length - 1] ?? null,
        nextRedo: future.current[future.current.length - 1] ?? null,
    };
}
