'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { saveEdit, saveEditOnLeave } from '@/lib/edit/api';
import type { EditDoc } from '@/lib/edit/doc';

/**
 * Saving for the editor, with no Save button (the first need in
 * docs/editor/EDITOR_RESEARCH.txt is "never lose an edit", and the worst
 * report there is work lost on a rename). The document and the name are both
 * saved about a second after they change. Saves go out one at a time, each
 * carrying the revision the server last gave, so this editor never conflicts
 * with itself. A failed save is tried again, less often each time. If the
 * server holds a newer revision (another tab or device) nothing more is
 * saved until the person picks one. Leaving the page sends what is waiting;
 * leaving while a save is failing makes the browser ask first.
 */

export type SaveState = 'saved' | 'saving' | 'error' | 'conflict';

const SAVE_DELAY_MS = 800;
const RETRY_MS = 4000;

interface Current { doc: EditDoc; name: string }

interface SaveRefs { rev: number; dirtyDoc: boolean; dirtyName: boolean; busy: boolean; blocked: boolean; failing: boolean; tries: number; timer: number }

/** Leaving (closing the tab, going back to the Library) sends what is still waiting. */
function useSaveOnLeave(editId: string, st: SaveRefs, live: { current: { read: () => Current } }) {
  useEffect(() => {
    // If a save is in the air its revision is not known yet, so this one is forced: the only writer it can overrule is this same editor.
    const leave = () => {
      if (st.blocked || (!st.dirtyDoc && !st.dirtyName)) return;
      const now = live.current.read();
      saveEditOnLeave(editId, { rev: st.rev, ...(st.dirtyDoc ? { doc: now.doc } : {}), ...(st.dirtyName ? { name: now.name } : {}), ...(st.busy ? { force: true } : {}) });
      st.dirtyDoc = false; st.dirtyName = false;
    };
    // While a save is failing or waiting on a choice, closing would lose work: let the browser ask first.
    const warn = (e: BeforeUnloadEvent) => { if (st.blocked || st.failing) e.preventDefault(); };
    window.addEventListener('pagehide', leave);
    window.addEventListener('beforeunload', warn);
    return () => { window.removeEventListener('pagehide', leave); window.removeEventListener('beforeunload', warn); window.clearTimeout(st.timer); leave(); };
  }, [editId, st, live]);
}

export function useAutosave(editId: string, firstRev: number, read: () => Current, onStored: (sent: EditDoc, stored: EditDoc) => void) {
  const [save, setSave] = useState<SaveState>('saved');
  const [problem, setProblem] = useState('');
  const s = useRef<SaveRefs>({ rev: firstRev, dirtyDoc: false, dirtyName: false, busy: false, blocked: false, failing: false, tries: 0, timer: 0 });
  const live = useRef({ read, onStored });
  live.current = { read, onStored };

  const send = useCallback(async (force = false): Promise<void> => {
    const st = s.current;
    window.clearTimeout(st.timer);
    if (st.busy || (st.blocked && !force)) return;
    const want = { doc: st.dirtyDoc || force, name: st.dirtyName };
    if (!want.doc && !want.name) return;
    st.busy = true; st.dirtyDoc = false; st.dirtyName = false;
    setSave('saving');
    const now = live.current.read();
    const r = await saveEdit(editId, { rev: st.rev, ...(want.doc ? { doc: now.doc } : {}), ...(want.name ? { name: now.name } : {}), ...(force ? { force: true } : {}) });
    st.busy = false;
    st.failing = !r.ok && !r.conflict;
    if (r.ok) {
      st.rev = r.rev; st.blocked = false; st.tries = 0;
      setProblem('');
      if (st.dirtyDoc || st.dirtyName) { void send(); return; }
      if (want.doc && r.doc) live.current.onStored(now.doc, r.doc);
      setSave('saved');
      return;
    }
    st.dirtyDoc = st.dirtyDoc || want.doc; st.dirtyName = st.dirtyName || want.name;
    if (r.conflict) { st.blocked = true; setSave('conflict'); return; }
    setProblem(r.refused ? r.message ?? '' : '');
    setSave('error');
    // A refused document is not sent again as it is; the next change (or an undo) tries again.
    if (r.refused) return;
    st.tries += 1;
    st.timer = window.setTimeout(() => void send(), Math.min(30_000, RETRY_MS * 2 ** (st.tries - 1)));
  }, [editId]);

  /** Something changed: save it in a moment. */
  const queue = useCallback((what: 'doc' | 'name') => {
    const st = s.current;
    if (what === 'doc') st.dirtyDoc = true; else st.dirtyName = true;
    if (st.blocked) return;
    setSave('saving');
    window.clearTimeout(st.timer);
    st.timer = window.setTimeout(() => void send(), SAVE_DELAY_MS);
  }, [send]);

  useSaveOnLeave(editId, s.current, live);

  /** Conflict answered with "Keep mine": this editor's version replaces the newer one. */
  const keepMine = useCallback(() => { void send(true); }, [send]);
  return { save, problem, queue, keepMine };
}
