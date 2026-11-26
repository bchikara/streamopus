'use client';

import { useCallback, useMemo, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type { LiveScene } from '@/lib/studio/routing';
import { useStageState } from '@/lib/studio/stageStore';
import type { StudioMode } from './SceneStrip';

/**
 * Studio Mode (OBS Preview/Program; vMix and ATEM work the same way with a
 * shared preview bus): the lined-up next scene belongs to the crew, so the
 * host and every producer see the same "Next" and either can press
 * Transition. Whether my clicks line up (Studio Mode on) or cut straight to
 * air (off) is my own view setting. The pick lives on the server
 * (socket scene:next, backend utils/nextScene.ts) and clears itself once it
 * goes on air or stops being in the live setup.
 */
export function useStudioMode(o: { socket: Socket | null; sessionId: string; scene: LiveScene | null; me: string }): StudioMode {
  const { socket, sessionId, scene, me } = o;
  const [on, setOn] = useState(false);
  const shared = useStageState()?.next ?? null;
  // Only a pick for the setup that is live now counts (the server clears stale ones on its next state).
  const next = shared && scene && shared.setupId === scene.setupId && shared.sceneId !== scene.sceneId && scene.scenes.some((s) => s.id === shared.sceneId) ? shared : null;
  const setNext = useCallback((id: string | null) => { socket?.emit('scene:next', { sessionId, sceneId: id }); }, [socket, sessionId]);
  const transition = useCallback(() => {
    if (scene && next) socket?.emit('scene:set', { sessionId, setupId: scene.setupId, sceneId: next.sceneId });
  }, [scene, next, socket, sessionId]);
  const toggle = useCallback(() => setOn((v) => !v), []);
  return useMemo(() => ({
    on, toggle, setNext, transition,
    next: next?.sceneId ?? null,
    by: next ? (next.by === me ? 'you' : next.byName || 'someone') : null,
  }), [on, toggle, setNext, transition, next, me]);
}
