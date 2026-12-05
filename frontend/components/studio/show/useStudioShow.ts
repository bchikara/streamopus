'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Room } from 'livekit-client';
import type { Socket } from 'socket.io-client';
import { api } from '@/lib/api';
import { logger } from '@/lib/logger';
import { useStageState } from '@/lib/studio/stageStore';
import { clockOffset, readShow, type MomentCue, type ShowState } from '@/lib/stage/show';
import { useAlertCue, useMomentCue } from '@/lib/stage/useShow';
import type { AlertCue } from '@/lib/stage/alerts';
import { useStudioAlerts, type StudioAlerts } from './useStudioAlerts';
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
  | { type: 'layer'; id: string; on: boolean }
  /** A person's banner title (empty clears it). */
  | { type: 'title'; userId: string; title: string };

export interface StudioShow {
  show: ShowState | null;
  /** Server clock minus this clock, in ms. */
  offset: number;
  moment: MomentCue | null;
  busy: boolean;
  run: (action: ShowAction) => Promise<boolean>;
  /** The on-air scene's layers, for the Show panel's Graphics switches. */
  layers: Layer[];
  /** The alert playing now (LiveKit `alerts` data), drawn in the program's Alerts layer. */
  alert: AlertCue | null;
  /** The alert line for the Show panel's Alerts card. */
  alerts: StudioAlerts;
  /** A calm one-line notice (the studio's toast). */
  notify: (message: string) => void;
}

/**
 * The studio's side of the live show: the state from the stage state (socket),
 * the fired moment from the LiveKit room, and `run` for the panel and keys.
 * Values go on air through the server, so every producer and the stream see
 * the same thing; nothing here touches the saved scene.
 */
export function useStudioShow({ sessionId, room, socket = null, canRun = false, notify }: { sessionId: string; room: Room | null; socket?: Socket | null; canRun?: boolean; notify: (message: string) => void }): StudioShow {
  const state = useStageState();
  const current = state && state.sessionId === sessionId ? state : null;
  const show = useMemo(() => readShow(current?.show), [current?.show]);
  const serverNow = current?.serverNow;
  // Read when the state arrives, so a phone with a wrong clock still counts down with the stream.
  const offset = useMemo(() => clockOffset(serverNow, Date.now()), [serverNow]);
  const moment = useMomentCue(room);
  const alert = useAlertCue(room);
  const alerts = useStudioAlerts({ sessionId, socket, enabled: canRun, notify });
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

  const say = useCallback((m: string) => notifyRef.current(m), []);
  const active = current?.scene?.active;
  const layers = useMemo(() => active?.layers ?? [], [active]);
  return { show, offset, moment, busy, run, layers, alert, alerts, notify: say };
}
