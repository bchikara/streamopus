'use client';

import { useEffect } from 'react';
import { LIMITED_LINE } from '@/lib/stage/producerLimits';
import { whereEditsGo } from '@/lib/stage/whereEditsGo';

/**
 * The scene editor opened from inside the studio (audit 2026-12-04 #7).
 * Reference: StreamYard applies an overlay or brand edit to the live stage
 * the moment it is made, and OBS edits the Program scene in place (in Studio
 * Mode the Preview scene is the one lined up). No publish step: a save is on
 * stage within a second (backend services/stageState.ts onAirVersion), so the
 * editor only says, in one calm line under its bar, where this scene's edits
 * show (owner bug 2026-12-18, a hidden logo stayed on the stage).
 */

export interface StudioEditing {
  sessionId: string;
  /** The scene on stage now. */
  onAirSceneId: string | null;
  onAirName: string | null;
  /** Studio Mode's lined-up next scene, if any. */
  nextSceneId: string | null;
  /** A stream or the finished show is being made. */
  onAir: boolean;
  onClose: () => void;
  /** The studio's captured scene sources by key (useSceneSources, or the host's for a producer): the editor shows these and opens no device itself. */
  streams?: Map<string, MediaStream>;
  /** A producer without edit rights on the host's setup: arrange and reword only, kept for this session (backend utils/producerSceneRules.ts, utils/sceneOverlay.ts). */
  limited: boolean;
}

const LIMITED = LIMITED_LINE;

/** One calm line under the editor's bar: where this scene's edits show, and the producer's limits said up front. */
export function StudioBanner({ studio, sceneId, sceneName }: { studio: StudioEditing; sceneId: string; sceneName: string }) {
  const line = whereEditsGo({ sceneId, sceneName, onStageId: studio.onAirSceneId, onStageName: studio.onAirName, nextId: studio.nextSceneId, onAir: studio.onAir });
  return (
    <div data-testid="studio-edit-banner" className="border-b border-[#E3E5E8] bg-[#F6F7F8] px-4 py-1.5 text-[13px] text-[#4A4E55]">
      <p role="status" className="flex min-h-6 items-center gap-2">
        {line.where !== 'other' && <span aria-hidden className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${line.where === 'stage' && studio.onAir ? 'bg-[#FF3B1F]' : 'bg-black'}`} />}
        <span className="min-w-0 flex-1 truncate" data-testid="studio-edit-where">{line.text}</span>
      </p>
      {studio.limited && <p role="note" data-testid="studio-edit-limits" className="text-[12px]">{LIMITED}</p>}
    </div>
  );
}

/**
 * While the editor covers the studio, its keys stay in the editor: Delete,
 * arrows or a digit must not mute someone or switch the scene on air (the
 * studio's shortcuts listen on window; the editor's on document, before them).
 */
export function useKeysStayHere(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const stop = (e: KeyboardEvent) => e.stopPropagation();
    document.addEventListener('keydown', stop);
    return () => document.removeEventListener('keydown', stop);
  }, [on]);
}
