'use client';

import { useCallback, useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { logger } from '@/lib/logger';
import { hostFetch } from '@/components/tape/webinar/api';

/**
 * The crew's side of the view-only audience (backend
 * controllers/audienceController.ts): chat with moderation, and the people
 * with a hand up, an invite or a mute. Read once over REST when the panel
 * opens; live changes arrive on the studio socket's crew room
 * (audience:crew-chat / crew-hidden / crew-people). Lives inside the lazy
 * panel, so the studio never re-renders for audience chat while it is closed
 * (docs/STUDIO_PERFORMANCE.md).
 */

export interface CrewLine { id: string; registrantId: string; name: string; text: string; at: number; hidden: boolean }
export type Invite = 'none' | 'open' | 'used' | 'expired';
export interface PersonRow { registrantId: string; name: string; handAt: number | null; muted: boolean; invite: Invite }
export interface CrewAudience {
  webinar: boolean; configured: boolean; settings: { enabled: boolean; capacity: number; chat: boolean };
  chat: CrewLine[]; people: PersonRow[];
}
export type PersonAct = 'mute' | 'unmute' | 'lower' | 'invite' | 'uninvite';

const KEEP = 300;

export function useAudienceCrew(socket: Socket | null, sessionId: string, open: boolean) {
  const [data, setData] = useState<CrewAudience | null>(null);
  const [failed, setFailed] = useState(false);
  const base = `/api/webinars/session/${sessionId}/audience`;

  const load = useCallback(async () => {
    try {
      const r = await hostFetch(base);
      if (!r.ok) { setFailed(true); return; }
      const b = (await r.json()) as { audience?: CrewAudience };
      if (b.audience) { setData(b.audience); setFailed(false); }
    } catch (e) {
      logger.warn('[audience] panel read failed', { error: (e as Error).message });
      setFailed(true);
    }
  }, [base]);

  const reloadPeople = useCallback(async () => {
    const r = await hostFetch(base).catch(() => null);
    const b = r?.ok ? ((await r.json()) as { audience?: CrewAudience }) : null;
    if (b?.audience) setData((d) => (d ? { ...d, people: b.audience?.people ?? d.people } : b.audience ?? null));
  }, [base]);

  useEffect(() => { if (open) void load(); }, [open, load]);

  useEffect(() => {
    if (!socket) return;
    const onLine = (p: { sessionId?: string; line?: CrewLine }) => {
      const line = p?.line;
      if (p?.sessionId !== sessionId || !line) return;
      setData((d) => (d && !d.chat.some((l) => l.id === line.id) ? { ...d, chat: [...d.chat, line].slice(-KEEP) } : d));
    };
    const onHidden = (p: { sessionId?: string; id?: string; hidden?: boolean }) => {
      if (p?.sessionId !== sessionId) return;
      setData((d) => (d ? { ...d, chat: d.chat.map((l) => (l.id === p.id ? { ...l, hidden: Boolean(p.hidden) } : l)) } : d));
    };
    const onPeople = (p: { sessionId?: string }) => { if (p?.sessionId === sessionId) void reloadPeople(); };
    socket.on('audience:crew-chat', onLine);
    socket.on('audience:crew-hidden', onHidden);
    socket.on('audience:crew-people', onPeople);
    return () => {
      socket.off('audience:crew-chat', onLine);
      socket.off('audience:crew-hidden', onHidden);
      socket.off('audience:crew-people', onPeople);
    };
  }, [socket, sessionId, reloadPeople]);

  const post = useCallback(async (path: string, body: Record<string, unknown> = {}): Promise<string | null> => {
    const r = await hostFetch(`${base}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    if (r?.ok) return null;
    const b = r ? ((await r.json().catch(() => ({}))) as { message?: string }) : {};
    return b.message ?? 'That did not go through. Try again.';
  }, [base]);

  const hide = useCallback((id: string, hidden: boolean) => post(`/messages/${id}/hide`, { hidden }), [post]);
  const person = useCallback(async (registrantId: string, act: PersonAct) => {
    const err = await post(`/attendees/${registrantId}/${act}`);
    if (!err) void reloadPeople();
    return err;
  }, [post, reloadPeople]);

  return { data, failed, retry: load, hide, person };
}
