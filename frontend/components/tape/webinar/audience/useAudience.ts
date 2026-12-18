'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { API_BASE_URL } from '@/lib/api-config';
import { logger } from '@/lib/logger';
import type { InteractAction, InteractView } from '@/lib/studio/interact';
import {
  dropLine, mergeChat, personalView, readAudienceInteract,
  type AudienceInteract, type AudienceMe, type ChatLine,
} from '@/lib/webinar/audience';

/**
 * The watch page's one socket (backend socket/audienceSocket.ts): the
 * registrant's watch link is the handshake, so nothing here needs an account.
 * Everything answers through acknowledgements; a refusal (rate limit, chat
 * off, muted) comes back as one calm line. On every (re)connect it asks for
 * the current chat, polls/Q&A and its own state again, so a dropped
 * connection heals itself without a reload.
 */

export interface Answer { ok: boolean; message?: string; [k: string]: unknown }
export type Admission = { ok: true; player: { src: string; script: string } } | { ok: false; waiting: 'not-live' | 'full' | 'off' };

export interface Audience {
  connected: boolean;
  /** The show is recording (hello on every (re)connect, then audience:recording from the server). */
  recording: boolean;
  chatOn: boolean;
  chat: ChatLine[];
  view: InteractView | null;
  me: AudienceMe;
  sendChat: (text: string) => Promise<Answer>;
  act: (a: InteractAction) => Promise<Answer>;
  setHand: (up: boolean) => Promise<Answer>;
  watch: () => Promise<Admission>;
  unwatch: () => void;
}

const ACK_MS = 8_000;
const offline: Answer = { ok: false, message: 'Not connected. Trying again.' };

function ask(socket: Socket | null, event: string, payload?: Record<string, unknown>): Promise<Answer> {
  if (!socket?.connected) return Promise.resolve(offline);
  return new Promise((resolve) => {
    const done = (err: Error | null, res: unknown) => resolve(err || !res || typeof res !== 'object' ? offline : res as Answer);
    if (payload) socket.timeout(ACK_MS).emit(event, payload, done);
    else socket.timeout(ACK_MS).emit(event, done);
  });
}

interface Mine { votes: Record<string, string[]>; upvoted: Set<string>; asked: Set<string> }

function useSocketFeed(token: string, sessionId: string, onRefresh: () => void) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [recording, setRecording] = useState(false);
  const [chatOn, setChatOn] = useState(true);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [raw, setRaw] = useState<AudienceInteract | null>(null);
  const [me, setMe] = useState<AudienceMe>({ muted: false, hand: false, invite: 'none' });
  const refresh = useRef(onRefresh);
  refresh.current = onRefresh;

  useEffect(() => {
    const s = io(API_BASE_URL, { auth: { watch: token }, withCredentials: false, transports: ['websocket', 'polling'], reconnectionDelayMax: 10_000 });
    const hello = () => {
      void ask(s, 'audience:hello').then((a) => {
        if (!a.ok) return;
        setChatOn(a.chatOn !== false);
        setRecording(a.recording === true);
        setChat((cur) => mergeChat(cur, Array.isArray(a.chat) ? a.chat as ChatLine[] : []));
        const view = readAudienceInteract(a.interact);
        if (view) setRaw(view);
        if (a.me && typeof a.me === 'object') setMe(a.me as AudienceMe);
      });
    };
    s.on('connect', () => { setConnected(true); hello(); });
    s.on('disconnect', () => setConnected(false));
    s.on('connect_error', (e: Error) => logger.debug('[watch] audience socket not connected', { error: e.message }));
    s.on('audience:chat', (line: ChatLine) => setChat((cur) => mergeChat(cur, [line])));
    s.on('audience:chat-hidden', (p: { id?: string }) => { if (p?.id) setChat((cur) => dropLine(cur, String(p.id))); });
    s.on('audience:interact', (v: unknown) => { const view = readAudienceInteract(v); if (view) setRaw(view); });
    s.on('audience:me', (m: AudienceMe) => setMe(m));
    s.on('audience:refresh', () => refresh.current());
    s.on('audience:recording', (p: { on?: unknown }) => setRecording(p?.on === true));
    setSocket(s);
    return () => { s.removeAllListeners(); s.close(); setSocket(null); };
  }, [token, sessionId]);

  return { socket, connected, recording, chatOn, chat, raw, me, setMe };
}

export function useAudience(token: string, sessionId: string, onRefresh: () => void): Audience {
  const feed = useSocketFeed(token, sessionId, onRefresh);
  const { socket, setMe } = feed;
  const [mine, setMine] = useState<Mine>({ votes: {}, upvoted: new Set(), asked: new Set() });

  const act = useCallback(async (a: InteractAction): Promise<Answer> => {
    const r = await ask(socket, 'audience:interact', { action: a });
    if (!r.ok) return r;
    setMine((m) => {
      if (a.type === 'poll:vote') return { ...m, votes: { ...m.votes, [a.id]: a.choice } };
      if (a.type === 'qa:upvote') { const up = new Set(m.upvoted); if (up.has(a.id)) up.delete(a.id); else up.add(a.id); return { ...m, upvoted: up }; }
      if (a.type === 'qa:ask' && typeof r.id === 'string') return { ...m, asked: new Set(m.asked).add(r.id) };
      return m;
    });
    return r.pending ? { ok: true, message: 'Sent. The host reviews questions before everyone sees them.' } : r;
  }, [socket]);

  const sendChat = useCallback((text: string) => ask(socket, 'audience:chat', { text }), [socket]);
  const setHand = useCallback(async (up: boolean) => {
    const r = await ask(socket, 'audience:hand', { up });
    if (r.ok && r.me && typeof r.me === 'object') setMe(r.me as AudienceMe);
    return r;
  }, [socket, setMe]);
  const watch = useCallback(async (): Promise<Admission> => {
    const r = await ask(socket, 'audience:watch');
    if (r.ok && r.player && typeof r.player === 'object') return { ok: true, player: r.player as { src: string; script: string } };
    const waiting = r.waiting === 'full' || r.waiting === 'off' ? r.waiting : 'not-live';
    return { ok: false, waiting };
  }, [socket]);
  const unwatch = useCallback(() => { socket?.emit('audience:unwatch'); }, [socket]);

  const view = useMemo(() => (feed.raw ? personalView(feed.raw, mine, sessionId) : null), [feed.raw, mine, sessionId]);
  return { connected: feed.connected, recording: feed.recording, chatOn: feed.chatOn, chat: feed.chat, view, me: feed.me, sendChat, act, setHand, watch, unwatch };
}
