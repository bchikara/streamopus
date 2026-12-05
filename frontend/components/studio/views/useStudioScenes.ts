'use client';

import { useState } from 'react';
import { useLiveStatus, type LiveStatus } from '@/hooks/useLiveStatus';
import { useProgramRecordingOn } from '@/lib/studio/programRecordingStore';
import { useAudioOnly } from '@/lib/studio/recordingModeStore';
import { useStageState } from '@/lib/studio/stageStore';
import type { LiveScene } from '@/lib/studio/routing';
import { sceneVisibility, type SceneVisibility, type StudioRole } from '@/lib/studio/sceneVisibility';

interface StudioScenes {
  /** What is really going out; the one poll the studio makes (the top bar reads it too). */
  live: LiveStatus;
  vis: SceneVisibility;
  /** A composed picture is really being made: a stream, the finished-show recording, or a rehearsal. */
  composing: boolean;
  /** "Plan the stream" from More: show the Scenes tab for this visit. */
  plan: () => void;
}

/** Whether scenes matter right now in the host / producer studio (lib/studio/sceneVisibility.ts). */
export function useStudioScenes(sessionId: string, role: StudioRole, liveScene: LiveScene | null, recording: boolean): StudioScenes {
  const canRun = role !== 'guest';
  const live = useLiveStatus(sessionId, canRun);
  const programOn = useProgramRecordingOn(sessionId);
  const audioOnly = useAudioOnly();
  const [planning, setPlanning] = useState(false);
  // A rehearsal runs the show as live, so scenes matter in it (components/studio/attendee/Rehearsal.tsx).
  const rehearsing = Boolean(useStageState()?.rehearsal?.on);
  const vis = sceneVisibility({
    role,
    live: live.live,
    // The finished show is not made in audio only (backend services/programRecording.ts).
    programRecording: programOn && !audioOnly,
    recording,
    setupChosen: Boolean(liveScene?.chosen) || rehearsing,
    hasScene: Boolean(liveScene?.active),
    planning,
    pending: Boolean(liveScene?.pending),
  });
  return { live, vis, composing: live.live || (programOn && !audioOnly) || rehearsing, plan: () => setPlanning(true) };
}
