'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useSocket } from '@/contexts/SocketContext';
import { anyActive, applyProgress, badgeOf, isActive, lastReady, newsOf, pollDelay, startProblem, type ExportChoice, type ExportProgress, type ExportView } from '@/lib/edit/exports';
import { cancelExport, deleteExport, listExports, startExport } from '@/lib/edit/exportsApi';
import { logger } from '@/lib/logger';
import type { EditStore, Flushed } from '../useEditDoc';

/**
 * The edit's exports as the server holds them. The list comes from REST, so
 * it is the same after closing the sheet or reloading the page. While
 * something is in progress and the tab is showing it is asked for again every
 * few seconds; the socket's `export-progress` only moves a bar sooner.
 */

const seenKey = (editId: string) => `cue-exports-seen:${editId}`;
const readSeen = (editId: string): string | null => { try { return window.localStorage.getItem(seenKey(editId)); } catch { return null; } };
const writeSeen = (editId: string, at: string) => { try { window.localStorage.setItem(seenKey(editId), at); } catch { /* private window: the sign simply resets on reload */ } };

function useTabHidden(): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const sync = () => setHidden(document.visibilityState === 'hidden');
    sync();
    document.addEventListener('visibilitychange', sync);
    return () => document.removeEventListener('visibilitychange', sync);
  }, []);
  return hidden;
}

/** The list, kept current: loaded once, polled while something is in progress, nudged by the socket. */
function useExportList(editId: string) {
  const [list, setList] = useState<ExportView[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [news, setNews] = useState('');
  const shown = useRef<ExportView[]>([]);
  const hidden = useTabHidden();
  const { socket } = useSocket();

  const put = useCallback((next: ExportView[]) => {
    const said = newsOf(shown.current, next);
    if (said) setNews(said);
    shown.current = next;
    setList(next);
  }, []);
  const refresh = useCallback(async () => {
    const next = await listExports(editId);
    if (next) put(next);
    setFailed(!next);
  }, [editId, put]);
  useEffect(() => { void refresh(); }, [refresh]);

  const delay = pollDelay(list ?? [], hidden);
  useEffect(() => {
    if (delay === null) return;
    const t = window.setInterval(() => void refresh(), delay);
    return () => window.clearInterval(t);
  }, [delay, refresh]);
  // Back on the tab: what happened meanwhile is shown at once.
  useEffect(() => { if (!hidden && anyActive(shown.current)) void refresh(); }, [hidden, refresh]);

  useEffect(() => {
    if (!socket) return;
    const onProgress = (p: ExportProgress) => {
      if (p.editId !== editId) return;
      if (!shown.current.some((e) => e.id === p.exportId) || !isActive(p.status)) { void refresh(); return; }
      put(applyProgress(shown.current, p));
    };
    socket.on('export-progress', onProgress);
    return () => { socket.off('export-progress', onProgress); };
  }, [socket, editId, put, refresh]);

  return { list, failed, news, refresh, put, shown };
}

/** Why the export cannot start when the edit could not be saved first. */
function unsavedReason(done: Extract<Flushed, { ok: false }>): string {
  if (done.why === 'conflict') return 'Your changes are not saved yet: this edit was changed somewhere else and could not be merged. Load the newer version (at the top of the editor), then export.';
  if (done.why === 'refused') return `Your latest changes could not be saved, so the export was not started. ${done.message ?? ''}`.trim();
  return 'Your latest changes could not be saved, so the export was not started. Check your connection and try again.';
}

export function useExports(editId: string, store: Pick<EditStore, 'flush' | 'saved'>, open: boolean) {
  const { list, failed, news, refresh, put, shown } = useExportList(editId);
  const [seenAt, setSeenAt] = useState<string | null>(null);
  const { flush, saved } = store;
  useEffect(() => { if (open) void refresh(); }, [open, refresh]);

  // What has been looked at: everything finished so far, the first time and whenever the sheet is open.
  const loaded = list !== null;
  const newest = lastReady(list ?? []);
  useEffect(() => {
    if (!loaded) return;
    const stored = readSeen(editId);
    if (stored !== null && !open) { setSeenAt(stored); return; }
    const at = stored !== null && stored > newest ? stored : newest;
    writeSeen(editId, at);
    setSeenAt(at);
  }, [editId, loaded, newest, open]);

  /** Saves what is pending, then starts the export of exactly that revision. Returns what went wrong, or null. */
  const start = useCallback(async (choice: ExportChoice): Promise<string | null> => {
    const done = await flush();
    if (!done.ok) return unsavedReason(done);
    const r = await startExport(editId, choice, done.rev);
    if (!r.ok) { logger.warn('Export did not start', { status: r.status }); return startProblem(r.status, r.message); }
    put([r.export, ...shown.current.filter((e) => e.id !== r.export.id)]);
    return null;
  }, [editId, flush, put, shown]);

  const cancel = useCallback(async (id: string): Promise<boolean> => {
    const row = await cancelExport(id);
    if (row) put(shown.current.map((e) => (e.id === id ? row : e))); else void refresh();
    return Boolean(row);
  }, [put, refresh, shown]);

  const remove = useCallback(async (id: string): Promise<boolean> => {
    const gone = await deleteExport(id);
    if (gone) put(shown.current.filter((e) => e.id !== id));
    return gone;
  }, [put, shown]);

  return { editId, list, failed, news, /** The edit as saved now, for "made from an earlier version". */ saved, refresh, start, cancel, remove, badge: badgeOf(list ?? [], seenAt) };
}

export type Exports = ReturnType<typeof useExports>;
