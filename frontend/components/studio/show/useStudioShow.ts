'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Room } from 'livekit-client';
import { api } from '@/lib/api';
import { logger } from '@/lib/logger';
import { useStageState } from '@/lib/studio/stageStore';
import { clockOffset, readShow, type MomentCue, type ShowState } from '@/lib/stage/show';
import { useMomentCue } from '@/lib/stage/useShow';
import type { Layer } from '@/lib/stage/scene';

/** One Show panel request (backend utils/showState.ts parseShowAction). */
export type ShowAction =
  | { type: 'clean'; on: boolean }
  | { type: 'lowerThird'; title?: string; subtitle?: string; seconds?: number }
  | { type: 'lowerThirdHide' }
  | { type: 'moment'; text?: string; seconds?: number }
  | { type: 'countdown'; op: 'start' | 'pause' | 'reset' | 'toggle'; minutes?: number }
  | { type: 'goal'; on?: boolean; label?: string; current?: number; target?: number; delta?: number }
  | { type: 'ticker'; on?: boolean; text?: string }
  | { type: 'layer'; id: string; on: boolean };

export interface StudioShow {
  show: ShowState | null;
  /** Server clock minus this clock, in ms. */
  offset: number;
  moment: MomentCue | null;
  busy: boolean;
  run: (action: ShowAction) => Promise<boolean>;
  /** The on-air scene's layers, for the Show panel's Graphics switches. */
  layers: Layer[];
}

/**
 * The studio's side of the live show: the state from the stage state (socket),
 * the fired moment from the LiveKit room, and `run` for the panel and keys.
 * Values go on air through the server, so every producer and the stream see
 * the same thing; nothing here touches the saved scene.
 */
export function useStudioShow({ sessionId, room, notify }: { sessionId: string; room: Room | null; notify: (message: string) => void }): StudioShow {
  const state = useStageState();
  const current = state && state.sessionId === sessionId ? state : null;
  const show = useMemo(() => readShow(current?.show), [current?.show]);
  const serverNow = current?.serverNow;
  // Read when the state arrives, so a phone with a wrong clock still counts down with the stream.
  const offset = useMemo(() => clockOffset(serverNow, Date.now()), [serverNow]);
  const moment = useMomentCue(room);
  const [busy, setBusy] = useState(false);
  const notifyRef = useRef(notify);
  useEffect(() => { notifyRef.current = notify; }, [notify]);

  const run = useCallback(async (action: ShowAction) => {
    setBusy(true);
    const res = await api.post<never>(`/api/sessions/${sessionId}/show`, action);
    setBusy(false);
    if (!res.success) {
      logger.warn('[show] action refused', { type: action.type, message: res.message });
      notifyRef.current(res.status === 0 ? 'Cannot reach Cue. Check your connection.' : res.message || 'That did not go on air.');
      return false;
    }
    return true;
  }, [sessionId]);

  const active = current?.scene?.active;
  const layers = useMemo(() => active?.layers ?? [], [active]);
  return { show, offset, moment, busy, run, layers };
}
