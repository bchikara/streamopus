'use client';

import { useCallback, useRef, useState } from 'react';
import type { Edit } from '@/lib/edit/api';
import type { EditDoc } from '@/lib/edit/doc';
import { useAutosave } from './useAutosave';

/**
 * The edit being worked on: the document, its name, undo and redo. Same
 * rules as the scene editor's document (setups/scenes/useSceneDoc.ts): every
 * finished change is one named undo step ("Deleted 3.2 s", "Split") and is
 * saved a moment later (useAutosave.ts); a drag shows live through `preview`
 * and becomes one step on `settle`.
 */

export type { SaveState } from './useAutosave';
interface Step { doc: EditDoc; label: string }
const HISTORY = 200;

/** Undo and redo over whole documents; `show` puts one on screen and saves it. */
function useHistory(committed: { current: EditDoc }, show: (next: EditDoc) => void, say: (text: string) => void) {
  const past = useRef<Step[]>([]);
  const future = useRef<Step[]>([]);
  const push = useCallback((label: string) => {
    past.current = [...past.current.slice(-(HISTORY - 1)), { doc: committed.current, label }];
    future.current = [];
  }, [committed]);
  const undo = useCallback(() => {
    const prev = past.current.pop();
    if (!prev) return;
    future.current = [{ doc: committed.current, label: prev.label }, ...future.current];
    say(`Undid: ${prev.label}`);
    show(prev.doc);
  }, [committed, show, say]);
  const redo = useCallback(() => {
    const [next, ...rest] = future.current;
    if (!next) return;
    future.current = rest;
    past.current = [...past.current, { doc: committed.current, label: next.label }];
    say(`Redid: ${next.label}`);
    show(next.doc);
  }, [committed, show, say]);
  return { past, future, push, undo, redo };
}

export function useEditDoc(edit: Edit) {
  const [doc, setDoc] = useState<EditDoc>(edit.doc);
  const [name, setName] = useState(edit.name);
  const [notice, setNotice] = useState<string | null>(null);
  const [, setDepth] = useState(0); // re-render when the history changes
  const committed = useRef(edit.doc);
  const latest = useRef(edit.doc);
  const nameRef = useRef(edit.name);

  const read = useCallback(() => ({ doc: committed.current, name: nameRef.current }), []);
  // The server drops what it cannot keep: when nothing changed here meanwhile, show what it really stored.
  const onStored = useCallback((sent: EditDoc, stored: EditDoc) => {
    if (committed.current !== sent || latest.current !== sent || JSON.stringify(stored) === JSON.stringify(sent)) return;
    committed.current = stored; latest.current = stored; setDoc(stored);
  }, []);
  const saving = useAutosave(edit.id, edit.rev, read, onStored);
  const { queue } = saving;

  const show = useCallback((next: EditDoc) => {
    committed.current = next;
    latest.current = next;
    setDoc(next);
    setDepth((d) => d + 1);
    queue('doc');
  }, [queue]);
  const say = useCallback((text: string) => setNotice(text), []);
  const history = useHistory(committed, show, say);
  const { push } = history;

  /** Live change during a drag: shown at once, not yet an undo step, not saved. */
  const preview = useCallback((next: EditDoc) => { latest.current = next; setDoc(next); }, []);
  /** Finished change: one named undo step, then saved. */
  const commit = useCallback((next: EditDoc, label: string) => { push(label); show(next); }, [push, show]);
  /** End of a drag: what is on screen becomes one undo step. */
  const settle = useCallback((label: string) => { if (latest.current !== committed.current) commit(latest.current, label); }, [commit]);
  /** A drag given up: back to the last finished state. */
  const cancel = useCallback(() => { latest.current = committed.current; setDoc(committed.current); }, []);
  const rename = useCallback(async (next: string) => { nameRef.current = next; setName(next); queue('name'); return true; }, [queue]);
  const clearNotice = useCallback(() => setNotice(null), []);

  const { past, future } = history;
  return {
    doc, name, notice, preview, commit, settle, cancel, rename, say, clearNotice,
    undo: history.undo, redo: history.redo,
    save: saving.save, /** Why the server refused the last save, in its words; empty otherwise. */ problem: saving.problem, keepMine: saving.keepMine,
    /** The last finished document (what a drag started from). */
    base: () => committed.current,
    /** What is on screen right now, a drag in progress included. */
    current: () => latest.current,
    canUndo: past.current.length > 0, canRedo: future.current.length > 0,
    undoLabel: past.current[past.current.length - 1]?.label ?? null, redoLabel: future.current[0]?.label ?? null,
  };
}

export type EditStore = ReturnType<typeof useEditDoc>;
