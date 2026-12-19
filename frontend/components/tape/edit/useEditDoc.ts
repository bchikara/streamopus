'use client';

import { useCallback, useRef, useState } from 'react';
import type { Edit } from '@/lib/edit/api';
import { settleRepeats, type EditDoc } from '@/lib/edit/doc';
import { clearDraft, unsavedDraft, type KeptDraft } from '@/lib/edit/draft';
import { reanchor } from '@/lib/edit/sounds';
import { useAutosave } from './useAutosave';
import { useRebase } from './collab/useRebase';

/**
 * The edit being worked on: the document, its name, undo and redo. Same
 * rules as the scene editor's document (setups/scenes/useSceneDoc.ts): every
 * finished change is one named undo step ("Deleted 3.2 s", "Split") and is
 * saved a moment later (useAutosave.ts); a drag shows live through `preview`
 * and becomes one step on `settle`. `flush()` saves what is waiting and
 * answers with the saved revision; `saved` is the revision and document
 * fingerprint the server holds now. Changes a previous visit could not save
 * are offered back once (`draft`, `restoreDraft`, `dropDraft`).
 *
 * With others in the same edit (collab-coediting): their saved changes are
 * merged in as they land (collab/useRebase.ts). An undo step remembers the
 * document before and after it; when others changed the edit since, undo
 * takes back only the parts that step changed (lib/edit/merge.ts), never
 * theirs. A viewer's store is read only: nothing changes and nothing saves.
 */

export type { Flushed, SaveState } from './useAutosave';
interface Step { before: EditDoc; after: EditDoc; label: string }
const HISTORY = 200;

/** Undo and redo; `show` puts a document on screen and saves it. */
function useHistory(committed: { current: EditDoc }, show: (next: EditDoc) => void, say: (text: string) => void, toward: (from: EditDoc, to: EditDoc) => EditDoc) {
  const past = useRef<Step[]>([]);
  const future = useRef<Step[]>([]);
  const push = useCallback((label: string, before: EditDoc, after: EditDoc) => {
    past.current = [...past.current.slice(-(HISTORY - 1)), { before, after, label }];
    future.current = [];
  }, []);
  const undo = useCallback(() => {
    const step = past.current.pop();
    if (!step) return;
    const next = toward(step.after, step.before);
    future.current = [{ before: next, after: committed.current, label: step.label }, ...future.current];
    say(`Undid: ${step.label}`);
    show(next);
  }, [committed, show, say, toward]);
  const redo = useCallback(() => {
    const [step, ...rest] = future.current;
    if (!step) return;
    future.current = rest;
    const next = toward(step.before, step.after);
    past.current = [...past.current, { before: committed.current, after: next, label: step.label }];
    say(`Redid: ${step.label}`);
    show(next);
  }, [committed, show, say, toward]);
  return { past, future, push, undo, redo };
}

/** What a previous visit could not save (lib/edit/draft.ts), offered back once. */
function useKeptDraft(edit: Edit, commit: (next: EditDoc, label: string) => void, rename: (next: string) => Promise<boolean>, expect: (saveId: string) => void, unsaved: () => boolean) {
  const [draft, setDraft] = useState<KeptDraft | null>(() => unsavedDraft(edit.id, edit));
  /** Brings the kept changes back as one undo step. */
  const restoreDraft = useCallback(() => {
    if (!draft) return;
    expect(draft.sentAs);
    commit(draft.doc, 'Restored unsaved changes');
    if (draft.name && draft.name !== edit.name) void rename(draft.name);
    setDraft(null);
  }, [draft, edit.name, commit, expect, rename]);
  /** Keeps the server's version; the kept changes are thrown away unless newer ones have replaced them. */
  const dropDraft = useCallback(() => { if (!unsaved()) clearDraft(edit.id); setDraft(null); }, [edit.id, unsaved]);
  return { draft: draft ? { at: draft.at } : null, restoreDraft, dropDraft };
}

const VIEW_ONLY = 'You can view this edit, not change it. Ask an admin for Editor access.';

export function useEditDoc(edit: Edit, canEdit = true) {
  const [doc, setDoc] = useState<EditDoc>(edit.doc);
  const [name, setName] = useState(edit.name);
  const [notice, setNotice] = useState<string | null>(null);
  const [readOnly, setReadOnly] = useState(!canEdit);
  const ro = useRef(!canEdit);
  ro.current = readOnly;
  const [, setDepth] = useState(0); // re-render when the history changes
  const committed = useRef(edit.doc);
  const latest = useRef(edit.doc);
  /** Where a drag in progress started from (null: no drag). */
  const dragFrom = useRef<EditDoc | null>(null);
  const nameRef = useRef(edit.name);
  const say = useCallback((text: string) => setNotice(text), []);

  const read = useCallback(() => ({ doc: committed.current, name: nameRef.current }), []);
  // The server drops what it cannot keep: when nothing changed here meanwhile, show what it really stored.
  const onStored = useCallback((sent: EditDoc, stored: EditDoc) => {
    if (committed.current !== sent || latest.current !== sent || JSON.stringify(stored) === JSON.stringify(sent)) return;
    committed.current = stored; latest.current = stored; setDoc(stored);
  }, []);
  const merging = useRebase({ committed, latest, dragFrom, nameRef, setDoc, setName, say });
  const saving = useAutosave(edit.id, { rev: edit.rev, docHash: edit.docHash, doc: edit.doc, name: edit.name }, read, onStored, merging.rebase);
  const { queue } = saving;

  // Sounds kept with a moment of the take follow it through every change (lib/edit/sounds.ts); a repeat left alone keeps its stretch (lib/edit/doc.ts settleRepeats).
  const show = useCallback((raw: EditDoc) => {
    if (ro.current) { say(VIEW_ONLY); return; }
    const next = reanchor(settleRepeats(raw));
    committed.current = next;
    latest.current = next;
    dragFrom.current = null;
    setDoc(next);
    setDepth((d) => d + 1);
    queue('doc');
  }, [queue, say]);
  const history = useHistory(committed, show, say, merging.toward);
  const { push } = history;

  /** Live change during a drag: shown at once, not yet an undo step, not saved. */
  const preview = useCallback((raw: EditDoc) => {
    if (ro.current) return;
    dragFrom.current ??= committed.current;
    const next = reanchor(settleRepeats(raw)); latest.current = next; setDoc(next);
  }, []);
  /** Finished change: one named undo step, then saved. */
  const commit = useCallback((next: EditDoc, label: string) => {
    if (ro.current) { say(VIEW_ONLY); return; }
    const before = committed.current;
    show(next);
    push(label, before, committed.current);
  }, [push, show, say]);
  /** End of a drag: what is on screen becomes one undo step (others' changes that landed meanwhile are kept). */
  const settle = useCallback((label: string) => {
    if (latest.current === committed.current) { dragFrom.current = null; return; }
    commit(merging.landed(latest.current), label);
  }, [commit, merging]);
  /** A drag given up: back to the last finished state. */
  const cancel = useCallback(() => { dragFrom.current = null; latest.current = committed.current; setDoc(committed.current); }, []);
  const rename = useCallback(async (next: string) => {
    if (ro.current) { say(VIEW_ONLY); return false; }
    nameRef.current = next; setName(next); queue('name'); return true;
  }, [queue, say]);
  const clearNotice = useCallback(() => setNotice(null), []);
  const kept = useKeptDraft(edit, commit, rename, saving.expect, saving.unsaved);
  /** "Use mine" after a clash: my version of those parts as one undo step (it is saved like any change, so the others see it). */
  const keepMyVersion = useCallback(() => {
    const next = merging.mine();
    if (next) commit(next, `Used my version of ${merging.clash?.parts ?? 'the edit'}`);
  }, [merging, commit]);

  const { past, future } = history;
  return {
    doc, name, notice, preview, commit, settle, cancel, rename, say, clearNotice,
    undo: history.undo, redo: history.redo,
    save: saving.save, /** Why the server refused the last save, in its words; empty otherwise. */ problem: saving.problem,
    /** Saves what is waiting now. Answers with the saved revision, or why it is not saved. */
    flush: saving.flush,
    /** Someone else stored `rev` (their `edit:saved` notice): read it and merge it in. */
    pull: saving.pull,
    /** The last merge that kept someone else's version of a part this editor had also changed; `keepMyVersion`, `dismissClash`. */
    clash: merging.clash, keepMyVersion, dismissClash: merging.dismiss,
    /** True for a viewer, or after the person's access changed to view only. */
    readOnly, setReadOnly,
    /** The revision and document fingerprint the server holds (the fingerprint changes only when the document does). */
    saved: saving.saved,
    /** True while something on screen is not on the server yet. */
    unsaved: saving.unsaved,
    /** Changes from a previous visit that never reached the server, when there are any. */
    draft: kept.draft, restoreDraft: kept.restoreDraft, dropDraft: kept.dropDraft,
    /** The last finished document (what a drag started from). */
    base: () => committed.current,
    /** What is on screen right now, a drag in progress included. */
    current: () => latest.current,
    canUndo: past.current.length > 0, canRedo: future.current.length > 0,
    undoLabel: past.current[past.current.length - 1]?.label ?? null, redoLabel: future.current[0]?.label ?? null,
  };
}

export type EditStore = ReturnType<typeof useEditDoc>;
