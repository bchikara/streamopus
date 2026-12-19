'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { logger } from '@/lib/logger';
import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import { cleanForSave, type MeetingNotes } from '@/lib/meeting/notes';

/**
 * A meeting's notes with autosave (backend controllers/meetingNotesController.ts):
 * edits show at once and are sent 700 ms after the last keystroke, one save
 * at a time; ticks are sent straight away on their own route so a reader
 * (not only the host) can tick. Status runs saving -> saved, or failed with
 * the change kept on screen and Retry.
 */

/** aiOff: the workspace's meeting rules keep this meeting away from AI (not a missing key). */
export interface NotesReply { notes: MeetingNotes; saved: boolean; canEdit: boolean; canTick: boolean; aiAvailable: boolean; aiOff: boolean }
export type SaveState = 'idle' | 'saving' | 'saved' | 'failed';
export type WriteOutcome = 'ok' | 'not-set-up' | 'failed';
type Body = Pick<MeetingNotes, 'summary' | 'decisions' | 'actions'>;

const SAVE_DELAY_MS = 700;

function pickNotes(b: Record<string, unknown>): NotesReply | null {
  if (!b.notes || typeof b.notes !== 'object') return null;
  return { notes: b.notes as MeetingNotes, saved: Boolean(b.saved), canEdit: Boolean(b.canEdit), canTick: b.canTick !== false, aiAvailable: Boolean(b.aiAvailable), aiOff: Boolean(b.aiOff) };
}

export function useMeetingNotes(meetingId: string) {
  const q = useApiData<NotesReply>(`meeting-notes:${meetingId}`, () => getData(`/api/meetings/${meetingId}/notes`, pickNotes), { refreshOnReconnect: false });
  const [state, setState] = useState<SaveState>('idle');
  const pending = useRef<Body | null>(null);
  const timer = useRef<number | null>(null);
  const running = useRef(false);
  const { setData } = q;
  /** Changes the loaded notes; nothing to change before the first load. */
  const patch = useCallback((fn: (prev: NotesReply) => NotesReply) => {
    setData((prev) => (prev ? fn(prev) : (prev as unknown as NotesReply)));
  }, [setData]);

  const flush = useCallback(async (): Promise<void> => {
    if (running.current || !pending.current) return;
    running.current = true;
    const body = cleanForSave(pending.current);
    pending.current = null;
    setState('saving');
    const r = await api.put<unknown>(`/api/meetings/${meetingId}/notes`, body);
    running.current = false;
    if (!r.success) {
      logger.warn('Meeting notes save failed', { status: r.status });
      pending.current = pending.current ?? body;
      setState('failed');
      return;
    }
    patch((prev) => ({ ...prev, saved: true, notes: { ...prev.notes, source: 'edited' } }));
    if (pending.current) void flush(); else setState('saved');
  }, [meetingId, patch]);

  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  const edit = useCallback((next: Body) => {
    patch((prev) => ({ ...prev, notes: { ...prev.notes, ...next } }));
    pending.current = next;
    setState('saving');
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void flush(); }, SAVE_DELAY_MS);
  }, [flush, patch]);

  const tick = useCallback(async (actionId: string, done: boolean) => {
    patch((prev) => ({ ...prev, notes: { ...prev.notes, actions: prev.notes.actions.map((a) => (a.id === actionId ? { ...a, done } : a)) } }));
    // An edit waiting to be sent carries the tick too, so it cannot undo it.
    if (pending.current) pending.current = { ...pending.current, actions: pending.current.actions.map((a) => (a.id === actionId ? { ...a, done } : a)) };
    setState('saving');
    const r = await api.patch<unknown>(`/api/meetings/${meetingId}/notes/actions/${encodeURIComponent(actionId)}`, { done });
    if (!r.success) {
      patch((prev) => ({ ...prev, notes: { ...prev.notes, actions: prev.notes.actions.map((a) => (a.id === actionId ? { ...a, done: !done } : a)) } }));
      setState('failed');
      return;
    }
    patch((prev) => ({ ...prev, saved: true }));
    setState('saved');
  }, [meetingId, patch]);

  const write = useCallback(async (how: 'auto' | 'ai'): Promise<WriteOutcome> => {
    const r = await api.post<{ notes?: MeetingNotes }>(`/api/meetings/${meetingId}/notes/write`, { with: how });
    const body = r as unknown as { notes?: MeetingNotes; code?: string; data?: { notes?: MeetingNotes } };
    const notes = body.notes ?? body.data?.notes;
    if (!r.success || !notes) return body.code === 'ai-unavailable' || r.status === 503 ? 'not-set-up' : 'failed';
    pending.current = null;
    patch((prev) => ({ ...prev, notes, saved: true }));
    setState('saved');
    return 'ok';
  }, [meetingId, patch]);

  const retry = useCallback(() => { void flush(); }, [flush]);

  return { ...q, state, edit, tick, write, retrySave: retry };
}
