'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { loadEditDoc, outlivesPage, saveEdit, type Edit, type SaveBody } from '@/lib/edit/api';
import type { EditDoc } from '@/lib/edit/doc';
import { clearDraft, keepDraft, noteDraftSent } from '@/lib/edit/draft';

/**
 * Saving for the editor, with no Save button (the first need in
 * docs/editor/EDITOR_RESEARCH.txt is "never lose an edit", and the worst
 * report there is work lost on a rename). The document and the name go
 * through the same queue and are saved about a second after they change.
 *
 * Nothing waiting is ever dropped:
 * - Saves go out one at a time, each with the revision the server last gave.
 * - `flush()` sends what is waiting now and answers with the saved revision
 *   (export and leaving the editor use it).
 * - When the page is hidden, closed or reloaded, or the editor is left, what
 *   is waiting is sent at once. A small save is finished by the browser even
 *   after the page has gone. A save in the air that does not hold the latest
 *   change is replaced by one that does; it names the one it replaces, so the
 *   server takes it whether or not the first one arrived.
 * - A document too large to outlive its page makes the browser ask before
 *   closing, for as long as its save is on the way.
 * - Every change is also kept in this browser until the server has it
 *   (lib/edit/draft.ts), and offered back the next time the edit is opened.
 * A failed save is tried again, less often each time.
 *
 * Several people (collab-coediting, phase 1): the server orders saves by
 * revision and never lets one overwrite a newer one. When someone else saved
 * first (409 with their edit, or `pull` after their `edit:saved` notice), this
 * editor merges its unsaved changes onto theirs (lib/edit/merge.ts, through
 * `rebase`) and saves the result on top: nobody's stored work is replaced.
 * Only when their edit cannot be read does it stop and ask (`conflict`).
 */

export type SaveState = 'saved' | 'saving' | 'error' | 'conflict';
/** How a flush ended: the saved revision, or why what is on screen is not saved. */
export type Flushed = { ok: true; rev: number; docHash: string } | { ok: false; why: 'conflict' | 'refused' | 'failed'; message?: string };
/** The document and name the server holds at `rev`: what local changes are measured against. */
export interface Stored { doc: EditDoc; name: string }
/** After a merge: whether what is on screen still differs from what is stored (so it must be saved). */
export interface Rebased { doc: boolean; name: boolean }
/** Who made the change being merged in, when known. */
export interface Origin { name: string; parts: string[] }

const SAVE_DELAY_MS = 800;
const RETRY_MS = 4000;
const MAX_LOST = 8;
/** Merges in a row before the editor stops and asks (someone saving faster than this editor can). */
const MAX_REBASES = 6;

interface Current { doc: EditDoc; name: string }
interface Flight { id: string; doc: boolean; name: boolean; outlives: boolean; stop: AbortController; replaced: boolean }
interface SaveRefs {
  rev: number; docHash: string; base: Stored; dirtyDoc: boolean; dirtyName: boolean; blocked: boolean; failing: boolean; tries: number; timer: number; rebases: number;
  /** The save in the air, and the promise everything waiting on it shares. */
  flight: Flight | null; running: Promise<Flushed> | null;
  /** Saves whose answers were never seen: the next save names them. */
  lost: string[];
  /** The editor has been left: no more retries on a timer. */
  gone: boolean;
}
interface Live { read: () => Current; onStored: (sent: EditDoc, stored: EditDoc) => void; rebase: (base: Stored, theirs: Stored, by: Origin | null) => Rebased }
interface Shown { setSave: (s: SaveState) => void; setProblem: (p: string) => void; setSaved: (v: { rev: number; docHash: string }) => void }

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const dirty = (st: SaveRefs) => st.dirtyDoc || st.dirtyName;

/** Someone else's stored edit becomes the base; local changes are merged onto it and stay waiting when they still differ. */
function adopt(st: SaveRefs, theirs: Edit, live: { current: Live }, shown: Shown, by: Origin | null): void {
  const left = live.current.rebase(st.base, { doc: theirs.doc, name: theirs.name }, by);
  st.rev = Math.max(st.rev, theirs.rev); st.docHash = theirs.docHash; st.base = { doc: theirs.doc, name: theirs.name };
  st.dirtyDoc = left.doc; st.dirtyName = left.name; st.lost = []; st.blocked = false;
  shown.setSaved({ rev: st.rev, docHash: st.docHash });
}

/** One save and what its answer means. Runs again by itself when something changed while it was in the air. */
async function cycle(editId: string, st: SaveRefs, live: { current: Live }, shown: Shown, again: () => void): Promise<Flushed> {
  const now = live.current.read();
  const flight: Flight = { id: newId(), doc: st.dirtyDoc, name: st.dirtyName, outlives: false, stop: new AbortController(), replaced: false };
  const body: SaveBody = { rev: st.rev, saveId: flight.id, ...(st.lost.length ? { after: st.lost } : {}), ...(flight.doc ? { doc: now.doc } : {}), ...(flight.name ? { name: now.name } : {}) };
  flight.outlives = outlivesPage(JSON.stringify(body));
  st.flight = flight; st.dirtyDoc = false; st.dirtyName = false;
  shown.setSave('saving');
  noteDraftSent(editId, flight.id);
  const r = await saveEdit(editId, body, flight.stop.signal);
  // Replaced by a newer save as the page was hidden: that one's answer is the one that counts.
  if (flight.replaced) return st.running ?? { ok: false, why: 'failed' };
  st.flight = null;
  st.failing = !r.ok && !r.conflict;
  if (r.ok) {
    st.rev = Math.max(st.rev, r.rev); st.docHash = r.docHash; st.blocked = false; st.tries = 0; st.lost = []; st.rebases = 0;
    st.base = { doc: r.doc ?? (flight.doc ? now.doc : st.base.doc), name: r.name || now.name };
    shown.setProblem(''); shown.setSaved({ rev: st.rev, docHash: st.docHash });
    if (dirty(st)) return cycle(editId, st, live, shown, again);
    clearDraft(editId);
    if (flight.doc && r.doc) live.current.onStored(now.doc, r.doc);
    shown.setSave('saved');
    return { ok: true, rev: st.rev, docHash: st.docHash };
  }
  st.dirtyDoc = st.dirtyDoc || flight.doc; st.dirtyName = st.dirtyName || flight.name;
  if (r.conflict) {
    // Someone saved first: merge onto what they stored and save again at once (never over their save).
    const theirs = r.theirs ?? await loadEditDoc(editId);
    if (theirs && st.rebases < MAX_REBASES) {
      st.rebases += 1;
      adopt(st, theirs, live, shown, null);
      if (dirty(st)) return cycle(editId, st, live, shown, again);
      shown.setSave('saved');
      return { ok: true, rev: st.rev, docHash: st.docHash };
    }
    st.blocked = true; shown.setSave('conflict');
    return { ok: false, why: 'conflict' };
  }
  shown.setProblem(r.refused ? r.message ?? '' : '');
  shown.setSave('error');
  // A refused document is not sent again as it is; the next change (or an undo) tries again.
  if (r.refused) return { ok: false, why: 'refused', message: r.message };
  if (r.unanswered) st.lost = [...st.lost, flight.id].slice(-MAX_LOST);
  st.tries += 1;
  if (!st.gone) st.timer = window.setTimeout(again, Math.min(30_000, RETRY_MS * 2 ** (st.tries - 1)));
  return { ok: false, why: 'failed' };
}

/**
 * The page is being hidden or closed with a save in the air that does not
 * hold the latest change. Its answer may never be seen, and what follows it
 * would never be sent, so it is given up and counted as lost; the save that
 * replaces it names it.
 */
function giveUpFlight(st: SaveRefs): void {
  const flight = st.flight;
  if (!flight) return;
  flight.replaced = true;
  flight.stop.abort();
  st.dirtyDoc = st.dirtyDoc || flight.doc; st.dirtyName = st.dirtyName || flight.name;
  st.lost = [...st.lost, flight.id].slice(-MAX_LOST);
  st.flight = null; st.running = null;
}

/** Hiding, closing, reloading or leaving the editor sends what is waiting; the browser asks before closing while a save could still be lost. */
function useSaveOnLeave(st: SaveRefs, send: () => Promise<Flushed>) {
  useEffect(() => {
    st.gone = false;
    const hide = () => {
      if (st.blocked || !dirty(st)) return;
      if (st.flight) giveUpFlight(st);
      void send();
    };
    const hidden = () => { if (document.visibilityState === 'hidden') hide(); };
    const closing = (e: BeforeUnloadEvent) => {
      hide();
      // Asked only while leaving would lose work: a choice is waiting, a save is failing, or the save on its way is too large to outlive the page.
      if (st.blocked || st.failing || (st.flight && !st.flight.outlives)) e.preventDefault();
    };
    window.addEventListener('pagehide', hide);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('beforeunload', closing);
    return () => {
      window.removeEventListener('pagehide', hide);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('beforeunload', closing);
      // Left for another screen of the app: the page lives on, so the save finishes behind it.
      st.gone = true;
      window.clearTimeout(st.timer);
      if (!st.blocked && dirty(st)) void send();
    };
  }, [st, send]);
}

/** Someone else stored revision `rev`: once nothing of ours is in the air, read it and merge it in (serialised with saves). */
function usePull(editId: string, st: SaveRefs, live: { current: Live }, shown: { current: Shown }, send: () => Promise<Flushed>) {
  return useCallback((rev: number, by: Origin | null): Promise<void> => {
    const after = st.running ?? Promise.resolve<Flushed>({ ok: true, rev: st.rev, docHash: st.docHash });
    const run = after.then(async (): Promise<Flushed> => {
      if (rev <= st.rev) return { ok: true, rev: st.rev, docHash: st.docHash };
      const theirs = await loadEditDoc(editId);
      if (theirs && theirs.rev > st.rev) adopt(st, theirs, live, shown.current, by);
      return { ok: true, rev: st.rev, docHash: st.docHash };
    }).finally(() => { if (st.running === run) st.running = null; });
    st.running = run;
    return run.then(() => { if (dirty(st)) void send(); else if (!st.flight) shown.current.setSave('saved'); });
  }, [editId, st, live, shown, send]);
}

export function useAutosave(editId: string, first: { rev: number; docHash: string; doc: EditDoc; name: string }, read: () => Current, onStored: (sent: EditDoc, stored: EditDoc) => void, rebase: Live['rebase']) {
  const [save, setSave] = useState<SaveState>('saved');
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState({ rev: first.rev, docHash: first.docHash });
  const s = useRef<SaveRefs>({ rev: first.rev, docHash: first.docHash, base: { doc: first.doc, name: first.name }, dirtyDoc: false, dirtyName: false, blocked: false, failing: false, tries: 0, timer: 0, rebases: 0, flight: null, running: null, lost: [], gone: false });
  const live = useRef<Live>({ read, onStored, rebase });
  live.current = { read, onStored, rebase };
  const shown = useRef<Shown>({ setSave, setProblem, setSaved });

  /** Sends what is waiting, after the save in the air if there is one. Resolves when everything is saved, or says why not. */
  const send = useCallback((): Promise<Flushed> => {
    const st = s.current;
    window.clearTimeout(st.timer);
    if (st.running) return st.running.then((r) => (dirty(st) && r.ok ? send() : r));
    if (st.blocked) return Promise.resolve({ ok: false, why: 'conflict' });
    if (!dirty(st)) return Promise.resolve({ ok: true, rev: st.rev, docHash: st.docHash });
    const run: Promise<Flushed> = cycle(editId, st, live, shown.current, () => void send()).finally(() => { if (st.running === run) st.running = null; });
    st.running = run;
    return run;
  }, [editId]);

  /** Something changed: keep it in this browser now, save it in a moment. */
  const queue = useCallback((what: 'doc' | 'name') => {
    const st = s.current;
    if (what === 'doc') st.dirtyDoc = true; else st.dirtyName = true;
    keepDraft(editId, { rev: st.rev, at: Date.now(), ...live.current.read() });
    if (st.blocked) return;
    setSave('saving');
    window.clearTimeout(st.timer);
    st.timer = window.setTimeout(() => void send(), SAVE_DELAY_MS);
  }, [editId, send]);

  useSaveOnLeave(s.current, send);
  const pull = usePull(editId, s.current, live, shown, send);

  const flush = useCallback(() => send(), [send]);
  /** True while something on screen is not on the server yet. */
  const unsaved = useCallback(() => dirty(s.current) || s.current.flight !== null, []);
  /** A save sent by an earlier visit that may still be arriving: the next save is accepted on top of it. */
  const expect = useCallback((saveId: string) => { if (saveId) s.current.lost = [...s.current.lost, saveId].slice(-MAX_LOST); }, []);
  return { save, problem, saved, queue, flush, pull, unsaved, expect };
}
