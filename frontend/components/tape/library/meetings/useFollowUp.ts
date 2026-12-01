'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { logger } from '@/lib/logger';
import { getData } from '@/lib/net/loadError';
import { useApiData } from '@/lib/net/useApiData';
import {
  startingDraft, type FollowUpDraft, type Recipient, type ReminderView, type SavedFollowUp, type SendResult,
} from '@/lib/meeting/followUp';

/**
 * The host's follow-up and reminders (backend controllers/meetingFollowUpController.ts).
 * The draft autosaves 800 ms after the last change (nothing is sent by a
 * save); Send is its own call and answers per person. Reminders turn on and
 * off per action item; a refusal comes back as one line for that item.
 */

export interface FollowUpReply {
  followUp: SavedFollowUp | null;
  draft: { subject: string; body: string };
  recipients: Recipient[];
  defaultTo: string[];
  reminders: ReminderView[];
  aiAvailable: boolean;
}

export type DraftSave = 'idle' | 'saving' | 'saved' | 'failed';
export type RewriteOutcome = 'ok' | 'not-set-up' | 'failed';

const SAVE_DELAY_MS = 800;

function pick(b: Record<string, unknown>): FollowUpReply | null {
  if (!b.draft || !Array.isArray(b.recipients)) return null;
  return {
    followUp: (b.followUp as SavedFollowUp | null) ?? null,
    draft: b.draft as FollowUpReply['draft'],
    recipients: b.recipients as Recipient[],
    defaultTo: Array.isArray(b.defaultTo) ? (b.defaultTo as string[]) : [],
    reminders: Array.isArray(b.reminders) ? (b.reminders as ReminderView[]) : [],
    aiAvailable: Boolean(b.aiAvailable),
  };
}

function useDraftSave(meetingId: string) {
  const [save, setSave] = useState<DraftSave>('idle');
  const timer = useRef<number | null>(null);
  const pending = useRef<{ d: FollowUpDraft; source: string } | null>(null);
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);
  const flush = useCallback(async () => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    const r = await api.put<unknown>(`/api/meetings/${meetingId}/follow-up`, { ...p.d, source: p.source });
    if (!r.success) { logger.warn('Follow-up save failed', { status: r.status }); pending.current = pending.current ?? p; setSave('failed'); return; }
    setSave(pending.current ? 'saving' : 'saved');
  }, [meetingId]);
  const queue = useCallback((d: FollowUpDraft, source = 'edited') => {
    pending.current = { d, source };
    setSave('saving');
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { void flush(); }, SAVE_DELAY_MS);
  }, [flush]);
  const cancel = useCallback(() => { if (timer.current) window.clearTimeout(timer.current); pending.current = null; }, []);
  return { save, queue, retry: flush, cancel };
}

export function useFollowUp(meetingId: string, enabled: boolean) {
  const q = useApiData<FollowUpReply>(enabled ? `meeting-follow-up:${meetingId}` : null, () => getData(`/api/meetings/${meetingId}/follow-up`, pick), { refreshOnReconnect: false });
  const [draft, setDraft] = useState<FollowUpDraft | null>(null);
  const saver = useDraftSave(meetingId);
  const { setData } = q;
  useEffect(() => {
    if (q.data && !draft) setDraft(startingDraft(q.data.followUp, q.data.draft, q.data.defaultTo));
  }, [q.data, draft]);

  const edit = useCallback((next: FollowUpDraft, source?: 'template' | 'ai') => { setDraft(next); saver.queue(next, source); }, [saver]);

  const rewrite = useCallback(async (how: 'auto' | 'ai'): Promise<RewriteOutcome> => {
    const r = await api.post<unknown>(`/api/meetings/${meetingId}/follow-up/draft`, { kind: 'followup', with: how });
    const body = r as unknown as { draft?: { subject: string; body: string }; code?: string };
    if (!r.success || !body.draft) return body.code === 'ai-unavailable' || r.status === 503 ? 'not-set-up' : 'failed';
    const to = draft?.to ?? [];
    edit({ ...body.draft, to }, how === 'ai' ? 'ai' : 'template');
    return 'ok';
  }, [meetingId, draft, edit]);

  const send = useCallback(async (): Promise<{ results: SendResult[] } | { error: string }> => {
    if (!draft) return { error: 'Nothing to send yet' };
    saver.cancel();
    const r = await api.post<unknown>(`/api/meetings/${meetingId}/follow-up/send`, draft);
    const body = r as unknown as { results?: SendResult[]; followUp?: SavedFollowUp; message?: string };
    if (!r.success || !body.results) return { error: body.message || 'That did not go through. Nothing was sent.' };
    const followUp = body.followUp;
    if (followUp) setData((prev) => (prev ? { ...prev, followUp } : (prev as unknown as FollowUpReply)));
    return { results: body.results };
  }, [meetingId, draft, saver, setData]);

  const remind = useCallback(async (actionId: string, on: boolean): Promise<string | null> => {
    const r = await api.put<unknown>(`/api/meetings/${meetingId}/reminders/${encodeURIComponent(actionId)}`, { on });
    const body = r as unknown as { reminders?: ReminderView[]; message?: string };
    if (!r.success || !body.reminders) return body.message || 'That did not go through. Try again.';
    const reminders = body.reminders;
    setData((prev) => (prev ? { ...prev, reminders } : (prev as unknown as FollowUpReply)));
    return null;
  }, [meetingId, setData]);

  /** After the notes were saved: the server may have moved or dropped reminders (a new date, owner or tick). */
  const refreshReminders = useCallback(async () => {
    const r = await api.get<unknown>(`/api/meetings/${meetingId}/follow-up`);
    const reminders = (r as unknown as { reminders?: ReminderView[] }).reminders;
    if (r.success && Array.isArray(reminders)) setData((prev) => (prev ? { ...prev, reminders } : (prev as unknown as FollowUpReply)));
  }, [meetingId, setData]);

  return { ...q, draft, edit, rewrite, send, remind, refreshReminders, save: saver.save, retrySave: saver.retry };
}
