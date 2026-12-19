'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type { StudioParticipant } from '@/contexts/studioTypes';
import { CUE_AUTO_HIDE_MS, cueToLabel, type CuePerson, type CueTo } from '@/lib/studio/cueCards';

/**
 * Cue cards in the studio (server: backend/src/socket/handlers/cueHandlers.ts).
 * Everyone receives them; the host and producers also send. Cards arrive on
 * this socket only (never room metadata), so nothing here is ever on air.
 */

export interface IncomingCue { id: string; from: string; fromName: string; text: string }
export interface OutgoingCue {
  key: string; id?: string; toLabel: string; text: string;
  status: 'sending' | 'sent' | 'seen' | 'refused'; message?: string; seenBy: string[];
}

const RECEIPT_SEEN_MS = 8_000;
const RECEIPT_UNSEEN_MS = 30_000;

interface CardEvent { sessionId: string; id: string; from: string; text: string }
interface SentEvent { sessionId: string; clientId: string; ok: boolean; id?: string; message?: string }
interface SeenEvent { sessionId: string; id: string; by: string }

const nameOf = (participants: Map<string, StudioParticipant>, id: string): string => {
  const p = participants.get(id);
  if (!p) return 'The crew';
  return `${p.userName || 'Someone'}${p.role === 'guest' ? '' : ` (${p.role})`}`;
};

function useTimers() {
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const all = timers.current;
    return () => { all.forEach(clearTimeout); all.clear(); };
  }, []);
  return useCallback((key: string, ms: number, run: () => void) => {
    const old = timers.current.get(key);
    if (old) clearTimeout(old);
    timers.current.set(key, setTimeout(() => { timers.current.delete(key); run(); }, ms));
  }, []);
}

function useIncoming(socket: Socket | null, sessionId: string, participants: Map<string, StudioParticipant>) {
  const [incoming, setIncoming] = useState<IncomingCue[]>([]);
  const later = useTimers();
  const namesRef = useRef(participants);
  useEffect(() => { namesRef.current = participants; }, [participants]);
  useEffect(() => {
    if (!socket) return;
    const onCard = (e: CardEvent) => {
      if (e.sessionId !== sessionId) return;
      setIncoming((cur) => [...cur.filter((c) => c.id !== e.id), { id: e.id, from: e.from, fromName: nameOf(namesRef.current, e.from), text: e.text }].slice(-3));
      later(`in:${e.id}`, CUE_AUTO_HIDE_MS, () => setIncoming((cur) => cur.filter((c) => c.id !== e.id)));
    };
    socket.on('cue:card', onCard);
    return () => { socket.off('cue:card', onCard); };
  }, [socket, sessionId, later]);
  const dismiss = useCallback((id: string) => {
    setIncoming((cur) => cur.filter((c) => c.id !== id));
    socket?.emit('cue:seen', { sessionId, id });
  }, [socket, sessionId]);
  return { incoming, dismiss };
}

function useOutgoing(socket: Socket | null, sessionId: string, people: CuePerson[], participants: Map<string, StudioParticipant>) {
  const [outgoing, setOutgoing] = useState<OutgoingCue[]>([]);
  const later = useTimers();
  const drop = useCallback((key: string) => setOutgoing((cur) => cur.filter((c) => c.key !== key)), []);
  const namesRef = useRef(participants);
  useEffect(() => { namesRef.current = participants; }, [participants]);
  useEffect(() => {
    if (!socket) return;
    const onSent = (e: SentEvent) => {
      if (e.sessionId !== sessionId) return;
      setOutgoing((cur) => cur.map((c) => (c.key === e.clientId ? { ...c, id: e.id, status: e.ok ? 'sent' : 'refused', message: e.message } : c)));
      later(e.clientId, RECEIPT_UNSEEN_MS, () => drop(e.clientId));
    };
    const onSeen = (e: SeenEvent) => {
      if (e.sessionId !== sessionId) return;
      setOutgoing((cur) => cur.map((c) => {
        if (c.id !== e.id) return c;
        later(c.key, RECEIPT_SEEN_MS, () => drop(c.key));
        const who = namesRef.current.get(e.by)?.userName || 'Someone';
        return { ...c, status: 'seen', seenBy: c.seenBy.includes(who) ? c.seenBy : [...c.seenBy, who] };
      }));
    };
    socket.on('cue:sent', onSent);
    socket.on('cue:seen', onSeen);
    return () => { socket.off('cue:sent', onSent); socket.off('cue:seen', onSeen); };
  }, [socket, sessionId, later, drop]);
  const send = useCallback((to: CueTo, text: string) => {
    if (!socket || !text.trim()) return;
    const key = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
    setOutgoing((cur) => [...cur, { key, toLabel: cueToLabel(to, people), text: text.trim(), status: 'sending' as const, seenBy: [] }].slice(-3));
    socket.emit('cue:send', { sessionId, to, text, clientId: key });
  }, [socket, sessionId, people]);
  return { outgoing, send, drop };
}

export type CueCards = ReturnType<typeof useCueCards>;

export function useCueCards({ socket, sessionId, participants, canSend }: {
  socket: Socket | null; sessionId: string; participants: Map<string, StudioParticipant>;
  /** Host and producers send; guests only receive. */
  canSend: boolean;
}) {
  const people = useMemo<CuePerson[]>(() => Array.from(participants.values())
    .map((p) => ({ userId: p.userId, name: p.userName || (p.role === 'guest' ? 'Guest' : p.role) })), [participants]);
  const guests = useMemo(() => Array.from(participants.values()).filter((p) => p.role === 'guest').map((p) => p.userId), [participants]);
  const { incoming, dismiss } = useIncoming(socket, sessionId, participants);
  const { outgoing, send, drop } = useOutgoing(socket, sessionId, people, participants);
  // The composer's target: null while closed, '' while open with no one chosen yet.
  const [composeTo, setComposeTo] = useState<CueTo | null>(null);
  const open = useCallback((to?: CueTo) => setComposeTo(to ?? ''), []);
  const close = useCallback(() => setComposeTo(null), []);
  return { canSend, people, guests, incoming, dismiss, outgoing, send, dropReceipt: drop, composeTo, open, close };
}
