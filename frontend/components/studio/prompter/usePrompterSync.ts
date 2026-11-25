'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { clockOffset, type PrompterView, type ShareMode } from '@/lib/studio/prompterSync';

/**
 * The shared teleprompter over the studio socket (server:
 * backend/src/socket/handlers/prompterHandlers.ts). The latest state lives in
 * a ref that prompters read every frame; React only re-renders when something
 * other than the position changes, so ten position updates a second never
 * re-render the studio.
 */

interface StateEvent { sessionId: string; now: number; view: PrompterView }
interface ScriptEvent { sessionId: string; html: string; rev: number }
interface ErrorEvent { sessionId: string; message: string }

export type PrompterCommand =
  | { action: 'play' } | { action: 'pause' }
  | { action: 'speed'; value: number } | { action: 'seek'; value: number } | { action: 'section'; value: number };

export interface PrompterReport { pos: number; rate: number; playing: boolean; speed: number; cmd: number }

/** Everything but the position: what the controls and banners show. */
const shapeOf = (v: PrompterView): string => JSON.stringify([v.playing, v.speed, v.cmd, v.jump, v.driverId, v.driverName, v.shares, v.scriptRev, v.mode]);

function useSyncOnConnect(socket: Socket | null, sessionId: string, enabled: boolean): void {
  useEffect(() => {
    if (!socket || !enabled) return;
    const sync = () => socket.emit('prompter:sync', { sessionId });
    sync();
    // The studio rejoins its rooms just after a reconnect; ask once more after that settles.
    let retry: ReturnType<typeof setTimeout> | undefined;
    const onConnect = () => { sync(); clearTimeout(retry); retry = setTimeout(sync, 1500); };
    socket.on('connect', onConnect);
    return () => { socket.off('connect', onConnect); clearTimeout(retry); };
  }, [socket, sessionId, enabled]);
}

export function usePrompterSync({ socket, sessionId, enabled = true }: { socket: Socket | null; sessionId: string; enabled?: boolean }) {
  const [view, setView] = useState<PrompterView | null>(null);
  const [script, setScript] = useState<{ html: string; rev: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const viewRef = useRef<PrompterView | null>(null);
  const offset = useRef(0);
  const shape = useRef('');

  useEffect(() => {
    if (!socket || !enabled) return;
    const onState = (e: StateEvent) => {
      if (e.sessionId !== sessionId) return;
      offset.current = clockOffset(e.now, Date.now());
      viewRef.current = e.view;
      const next = shapeOf(e.view);
      if (next !== shape.current) { shape.current = next; setView(e.view); }
    };
    const onScript = (e: ScriptEvent) => { if (e.sessionId === sessionId) setScript({ html: e.html, rev: e.rev }); };
    const onError = (e: ErrorEvent) => { if (e.sessionId === sessionId) setError(e.message); };
    socket.on('prompter:state', onState);
    socket.on('prompter:script', onScript);
    socket.on('prompter:error', onError);
    return () => { socket.off('prompter:state', onState); socket.off('prompter:script', onScript); socket.off('prompter:error', onError); };
  }, [socket, sessionId, enabled]);
  useSyncOnConnect(socket, sessionId, enabled);

  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 5000);
    return () => clearTimeout(t);
  }, [error]);

  const emit = useCallback((event: string, payload: Record<string, unknown> = {}) => {
    socket?.emit(event, { sessionId, ...payload });
  }, [socket, sessionId]);

  return {
    view, viewRef, script, error,
    serverNow: useCallback(() => Date.now() + offset.current, []),
    fetchScript: useCallback(() => emit('prompter:script'), [emit]),
    share: useCallback((to: string, mode: ShareMode | 'off') => emit('prompter:share', { to, mode }), [emit]),
    drive: useCallback((on: boolean) => emit('prompter:drive', { on }), [emit]),
    command: useCallback((command: PrompterCommand) => emit('prompter:command', { command }), [emit]),
    report: useCallback((r: PrompterReport) => emit('prompter:report', { ...r }), [emit]),
    scriptSaved: useCallback(() => emit('prompter:script-saved'), [emit]),
  };
}

export type PrompterSync = ReturnType<typeof usePrompterSync>;

/** Fetch the host's script when someone may read it, and again whenever the host saves it. */
export function useSharedScript(sync: PrompterSync, wanted: boolean): string {
  const rev = sync.view?.scriptRev;
  const { fetchScript } = sync;
  useEffect(() => { if (wanted && rev !== undefined) fetchScript(); }, [wanted, rev, fetchScript]);
  return wanted ? sync.script?.html ?? '' : '';
}
