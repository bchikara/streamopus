'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { RoomEvent, type Room } from 'livekit-client';
import { assetUrl } from '@/lib/stage/assets';
import { emptySynced, fromSnapshot, receive, type Synced } from '@/lib/stage/whiteboardSync';
import type { BoardDoc, LogEntry } from '@/lib/stage/whiteboardDoc';
import { logger } from '@/lib/logger';

/** LiveKit data topic the backend relays whiteboard entries on (services/whiteboardStore.ts). */
export const WHITEBOARD_TOPIC = 'whiteboard';

async function fetchFeed(sessionId: string, token: string): Promise<{ doc: BoardDoc; seq: number } | null> {
  const r = await fetch(assetUrl(`/api/sessions/${sessionId}/whiteboard/feed`), { headers: { Authorization: `Bearer ${token}` } });
  const body = (await r.json()) as { success?: boolean; doc?: BoardDoc; seq?: number };
  return body.success && body.doc && typeof body.seq === 'number' ? { doc: body.doc, seq: body.seq } : null;
}

/**
 * The stream renderer's copy of the whiteboard: it has no Cue account, so it
 * fetches the board with its LiveKit token (GET /api/sessions/:id/whiteboard/feed),
 * then applies the entries the server sends into the video room in seq order.
 * A missed entry (a gap in seq) fetches the board again.
 */
export function useBoardFeed(room: Room | null, token: string | null): BoardDoc | null {
  const [synced, setSynced] = useState<Synced | null>(null);
  const fetching = useRef(false);

  const load = useCallback(async () => {
    if (!room?.name || !token || fetching.current) return;
    fetching.current = true;
    try {
      const snap = await fetchFeed(room.name, token);
      if (snap) setSynced((s) => fromSnapshot(s ?? emptySynced(), snap.doc, snap.seq));
    } catch (error) {
      logger.warn('Whiteboard feed not loaded', error);
    } finally {
      fetching.current = false;
    }
  }, [room, token]);

  useEffect(() => {
    if (!room) return;
    const decoder = new TextDecoder();
    const onData = (payload: Uint8Array, _p?: unknown, _k?: unknown, topic?: string) => {
      if (topic !== WHITEBOARD_TOPIC) return;
      try {
        const msg = JSON.parse(decoder.decode(payload)) as { entries?: unknown };
        if (Array.isArray(msg.entries)) setSynced((s) => receive(s ?? emptySynced(), msg.entries as LogEntry[]));
      } catch { /* not ours */ }
    };
    const onConnected = () => { void load(); };
    room.on(RoomEvent.DataReceived, onData);
    room.on(RoomEvent.Connected, onConnected);
    if (room.name) void load();
    return () => { room.off(RoomEvent.DataReceived, onData); room.off(RoomEvent.Connected, onConnected); };
  }, [room, load]);

  useEffect(() => { if (synced?.gap) void load(); }, [synced?.gap, load]);

  return synced ? synced.confirmed : null;
}
