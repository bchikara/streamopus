'use client';

import dynamic from 'next/dynamic';
import { useCallback, useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import type { Scene } from '@/lib/stage/scene';
import type { LiveScene } from '@/lib/studio/routing';
import { getData } from '@/lib/net/loadError';
import { logger } from '@/lib/logger';
import { useProgramRecordingOn } from '@/lib/studio/programRecordingStore';
import { useAudioOnly } from '@/lib/studio/recordingModeStore';
import { ToolSkeleton } from '@/components/tape/states/Skeleton';
import { tapeFontVars } from '@/components/tape/fonts';
import { BTN_SECONDARY, DIALOG } from '@/components/tape/ui';

/**
 * Scene editing without leaving the show (audit 2026-12-04 #7). StreamYard
 * edits overlays in the studio's own side panel and OBS edits in place with
 * Studio Mode's Preview; Cue used to open the Setups editor in a new tab,
 * which never said the scene was on air. The same editor now opens over the
 * studio (the call keeps running underneath) and saves through the session
 * (host or producer, the Look card's rule). A save shows on stage at once, as
 * in StreamYard and OBS; one line says where this scene's edits show
 * (lib/stage/whereEditsGo.ts).
 */

const SceneEditor = dynamic(() => import('@/components/tape/setups/scenes/SceneEditor').then((m) => m.SceneEditor), {
  ssr: false, loading: () => <ToolSkeleton label="Opening the scene editor" />,
});

interface Loaded { id: string; name: string; scenes: Scene[]; scenesRev: number; /** False: a producer who may only arrange and reword. */ full?: boolean }

function useSessionScenes(sessionId: string) {
  const [setup, setSetup] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    getData<Loaded>(`/api/sessions/${sessionId}/scenes`, (b) => (b.setup && typeof b.setup === 'object' ? (b.setup as Loaded) : undefined))
      .then(setSetup)
      .catch((e: unknown) => { logger.warn('Studio scene editor could not load', { error: e instanceof Error ? e.message : String(e) }); setError('Could not open the scenes. Check your connection and try again.'); });
  }, [sessionId]);
  useEffect(load, [load]);
  return { setup, error, retry: load };
}

export interface StudioSceneEditorProps {
  sessionId: string;
  socket: Socket | null;
  scene: LiveScene;
  /** A stream is going out (useLiveStatus). */
  liveNow: boolean;
  isRecording: boolean;
  /** Studio Mode's lined-up next scene (components/stage/useStudioMode.ts), if any. */
  nextId?: string | null;
  /** The studio's captured scene sources by key: the editor previews these and never opens a camera again. */
  streams?: Map<string, MediaStream>;
  onClose: () => void;
}

export function StudioSceneEditor({ sessionId, scene, liveNow, isRecording, nextId = null, streams, onClose }: StudioSceneEditorProps) {
  const { setup, error, retry } = useSessionScenes(sessionId);
  const programOn = useProgramRecordingOn(sessionId);
  const audioOnly = useAudioOnly();
  // Same rule as the server (services/stageState.ts sessionOnAir): a stream, or a take making the finished show.
  // The server says so on the stage state (`held`); the local signals cover the moment before it arrives.
  const onAir = Boolean(scene.held) || liveNow || (isRecording && programOn && !audioOnly);
  useEffect(() => {
    if (!error) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [error, onClose]);
  if (error) {
    return (
      <div role="alertdialog" aria-label="Scene editor" className="fixed inset-0 z-[80] grid place-items-center bg-black/30 px-4">
        <div className={`w-full max-w-md p-6 ${DIALOG}`}>
          <p className="text-[15px]">{error}</p>
          <div className="mt-4 flex gap-2"><button type="button" onClick={retry} className={BTN_SECONDARY}>Try again</button><button type="button" onClick={onClose} className={BTN_SECONDARY}>Back to the show</button></div>
        </div>
      </div>
    );
  }
  if (!setup) return <div className={`${tapeFontVars} fixed inset-0 z-[80] font-tape`}><ToolSkeleton label="Opening the scene editor" /></div>;
  return (
    <div className={`${tapeFontVars} font-tape antialiased`}>
      <SceneEditor
        setupId={setup.id} setupName={setup.name} initial={setup.scenes} firstScene={scene.sceneId} rev={setup.scenesRev} brand={scene.brand}
        studio={{ sessionId, onAirSceneId: scene.sceneId, onAirName: scene.active?.name ?? null, nextSceneId: nextId, onAir, streams, onClose, limited: setup.full === false }}
      />
    </div>
  );
}
