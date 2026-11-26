'use client';

import { useEffect, useState } from 'react';
import { RoomEvent, type Room } from 'livekit-client';
import { applyOps, EMPTY_ANNOT, type AnnotOp, type AnnotState } from '@/lib/stage/annotation';

/** LiveKit data topic the backend relays drawing batches on (services/annotationStore.ts). */
export const ANNOTATE_TOPIC = 'annotate';

/**
 * The stream renderer's copy of the marks on the program: it has no Cue
 * account, so the server sends each drawing batch into the video room as a
 * data message. Malformed messages are ignored.
 */
export function useAnnotationFeed(room: Room | null): AnnotState {
  const [state, setState] = useState<AnnotState>(EMPTY_ANNOT);
  useEffect(() => {
    if (!room) return;
    const decoder = new TextDecoder();
    const onData = (payload: Uint8Array, _p?: unknown, _k?: unknown, topic?: string) => {
      if (topic !== ANNOTATE_TOPIC) return;
      try {
        const msg = JSON.parse(decoder.decode(payload)) as { ops?: unknown };
        if (Array.isArray(msg.ops)) setState((s) => applyOps(s, msg.ops as AnnotOp[], Date.now()));
      } catch { /* not ours */ }
    };
    room.on(RoomEvent.DataReceived, onData);
    return () => { room.off(RoomEvent.DataReceived, onData); };
  }, [room]);
  return state;
}
