'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { logger } from '@/lib/logger';
import { readShow } from '@/lib/stage/show';
import {
  addBatch, addToLane, patchMessage, readChatAir, readMessages, readState, readStatuses,
  type Removed, type StreamChatAction, type StreamChatState,
} from '@/lib/studio/streamChat';

/**
 * The combined stream chat for the host and producers (server: backend
 * socket/handlers/streamChatHandlers.ts). While mounted it watches the
 * session's chat (`streamchat:watch`, answered with the snapshot), merges the
 * pushed batches, and stops watching on unmount; the server keeps the chat a
 * few minutes after the last watcher left, so switching tabs loses nothing.
 * `act` resolves with the server's answer so the panel can say why in one line.
 */

export interface StudioStreamChat {
  state: StreamChatState | null;
  act: (action: StreamChatAction) => Promise<{ ok: boolean; message: string }>;
}

interface ResultEvent { sessionId: string; clientId: string; ok: boolean; message?: string }
type Payload = { sessionId?: unknown } & Record<string, unknown>;

const ANSWER_TIMEOUT_MS = 8_000;

function useStreamChatEvents(socket: Socket | null, sessionId: string, setState: React.Dispatch<React.SetStateAction<StreamChatState | null>>, waiting: React.RefObject<Map<string, (r: { ok: boolean; message: string }) => void>>): void {
  useEffect(() => {
    if (!socket) return;
    const mine = (p: Payload | null | undefined): p is Payload => Boolean(p) && p?.sessionId === sessionId;
    const watch = () => socket.emit('streamchat:watch', { sessionId });
    // The server answers only once this socket is back in the studio: after a reconnect, watch again when the stage state arrives.
    let fresh = false;
    const onConnect = () => { fresh = false; watch(); };
    const onStage = () => { if (!fresh) watch(); };
    const onState = (p: Payload) => { if (!mine(p)) return; const next = readState(p); if (next) { fresh = true; setState(next); } };
    const onMessages = (p: Payload) => {
      if (!mine(p)) return;
      const batch = readMessages(p.messages);
      setState((s) => (s ? { ...s, messages: addBatch(s.messages, batch), highlights: addToLane(s.highlights, batch) } : s));
    };
    const onStatus = (p: Payload) => { if (mine(p)) setState((s) => (s ? { ...s, statuses: readStatuses(p.statuses) } : s)); };
    const patch = (id: string, change: { hidden?: boolean; removed?: Removed }) => setState((s) => (s ? { ...s, messages: patchMessage(s.messages, id, change), highlights: patchMessage(s.highlights, id, change) } : s));
    const onHidden = (p: Payload) => { if (mine(p) && typeof p.id === 'string') patch(p.id, { hidden: p.hidden === true }); };
    const onRemoved = (p: Payload) => { if (mine(p) && typeof p.id === 'string' && (p.removed === 'deleted' || p.removed === 'timeout' || p.removed === 'ban')) patch(p.id, { removed: p.removed }); };
    const onMask = (p: Payload) => { if (mine(p)) setState((s) => (s ? { ...s, mask: p.on !== false } : s)); };
    // What is on stream comes back with the stage state's show (backend stageState show.chat).
    const onStageAir = (p: Payload) => {
      if (!mine(p) || !p.show) return;
      const show = readShow(p.show);
      if (show) setState((s) => (s ? { ...s, air: readChatAir(show.chat) } : s));
    };
    const onResult = (e: ResultEvent) => {
      if (e.sessionId !== sessionId) return;
      const done = waiting.current.get(e.clientId);
      if (!done) return;
      waiting.current.delete(e.clientId);
      done({ ok: e.ok, message: e.message ?? '' });
    };
    const on: Array<[string, (p: Payload) => void]> = [
      ['streamchat:state', onState], ['streamchat:messages', onMessages], ['streamchat:status', onStatus],
      ['streamchat:hidden', onHidden], ['streamchat:removed', onRemoved], ['streamchat:mask', onMask], ['stage-state', onStageAir],
      ['streamchat:result', onResult as unknown as (p: Payload) => void], ['connect', onConnect], ['stage-state', onStage],
    ];
    on.forEach(([e, f]) => socket.on(e, f));
    watch();
    return () => {
      on.forEach(([e, f]) => socket.off(e, f));
      socket.emit('streamchat:unwatch', { sessionId });
    };
  }, [socket, sessionId, setState, waiting]);
}

export function useStreamChat(socket: Socket | null, sessionId: string): StudioStreamChat {
  const [state, setState] = useState<StreamChatState | null>(null);
  const waiting = useRef(new Map<string, (r: { ok: boolean; message: string }) => void>());
  const seq = useRef(0);
  useStreamChatEvents(socket, sessionId, setState, waiting);

  const act = useCallback((action: StreamChatAction) => new Promise<{ ok: boolean; message: string }>((resolve) => {
    if (!socket?.connected) { resolve({ ok: false, message: 'Not connected. Try again in a moment.' }); return; }
    const clientId = `c${Date.now().toString(36)}${(seq.current += 1)}`;
    const timer = setTimeout(() => {
      if (!waiting.current.delete(clientId)) return;
      logger.warn('[streamchat] no answer', { type: action.type });
      resolve({ ok: false, message: 'Cue did not answer. Try again.' });
    }, ANSWER_TIMEOUT_MS);
    waiting.current.set(clientId, (r) => { clearTimeout(timer); resolve(r); });
    socket.emit('streamchat:act', { sessionId, clientId, action });
  }), [socket, sessionId]);

  return { state, act };
}
