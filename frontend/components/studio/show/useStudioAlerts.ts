'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { api } from '@/lib/api';
import { logger } from '@/lib/logger';
import type { AlertKind } from '@/lib/stage/alerts';
import { readLine, type AlertLine } from '@/lib/studio/alertLine';

export type { AlertLine, AlertLineEvent } from '@/lib/studio/alertLine';

/**
 * The studio's alert line (backend services/alerts/alertQueue.ts): read once
 * over REST, then kept current by the socket's `alerts:state`. Test, pause,
 * resume, skip and clear go through REST so a refusal comes back in words.
 */

export type AlertControl = 'pause' | 'resume' | 'skip' | 'clear';

export interface StudioAlerts {
  line: AlertLine;
  busy: boolean;
  test: (kind: AlertKind) => Promise<boolean>;
  control: (action: AlertControl) => Promise<boolean>;
}

const EMPTY: AlertLine = { paused: false, playing: null, waiting: [], recent: [] };
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function useStudioAlerts({ sessionId, socket, enabled, notify }: { sessionId: string; socket: Socket | null; enabled: boolean; notify: (message: string) => void }): StudioAlerts {
  const [line, setLine] = useState<AlertLine>(EMPTY);
  const [busy, setBusy] = useState(false);
  const notifyRef = useRef(notify);
  /** Counts socket states, so a REST reply older than the last pushed state does not overwrite it. */
  const pushed = useRef(0);
  useEffect(() => { notifyRef.current = notify; }, [notify]);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const seen = pushed.current;
    void api.get<unknown>(`/api/sessions/${sessionId}/alerts`).then((r) => { const l = r.success ? readLine(r.data) : null; if (live && l && pushed.current === seen) setLine(l); });
    return () => { live = false; };
  }, [sessionId, enabled]);

  useEffect(() => {
    if (!socket || !enabled) return;
    const onState = (raw: unknown) => {
      if (!isObj(raw) || raw.sessionId !== sessionId) return;
      const l = readLine(raw);
      if (!l) return;
      pushed.current += 1;
      setLine(l);
    };
    socket.on('alerts:state', onState);
    return () => { socket.off('alerts:state', onState); };
  }, [socket, sessionId, enabled]);

  const send = useCallback(async (path: string, body: unknown) => {
    setBusy(true);
    const seen = pushed.current;
    const res = await api.post<unknown>(`/api/sessions/${sessionId}/alerts/${path}`, body);
    setBusy(false);
    if (!res.success) {
      logger.warn('[alerts] refused', { path, message: res.message });
      notifyRef.current(res.status === 0 ? 'Cannot reach Cue. Check your connection.' : res.message || 'That did not work. Try again.');
      return false;
    }
    // The socket may already have sent a newer state (the alert started while this reply was on its way).
    const l = readLine(res.data);
    if (l && pushed.current === seen) setLine(l);
    return true;
  }, [sessionId]);

  const test = useCallback((kind: AlertKind) => send('test', { kind }), [send]);
  const control = useCallback((action: AlertControl) => send('control', { action }), [send]);
  return { line, busy, test, control };
}
