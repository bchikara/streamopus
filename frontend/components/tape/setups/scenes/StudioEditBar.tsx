'use client';

import { useEffect } from 'react';
import { Radio } from 'lucide-react';
import { BTN_PRIMARY_SM } from '@/components/tape/ui';
import { LIMITED_LINE } from '@/lib/stage/producerLimits';

/**
 * The scene editor opened from inside the studio (audit 2026-12-04 #7).
 * OBS Studio Mode and vMix keep editing next to the show: you change the
 * Preview, Program stays as it is until you Transition. Here the on-air
 * scene is pinned by the server (services/stageState.ts onAirVersion), so the
 * editor says so in one calm line under its bar and offers Send to air in
 * place; it never blocks the edit, and it says when viewers have the latest.
 */

export interface StudioEditing {
  sessionId: string;
  /** The scene viewers see now. */
  onAirSceneId: string | null;
  onAirName: string | null;
  /** A stream or the finished show is being made, so the on-air scene waits for Send to air. */
  onAir: boolean;
  /** The on-air scene was edited and viewers still see the earlier version. */
  pending: boolean;
  onSend: () => void;
  onClose: () => void;
  /** A producer without edit rights on the host's setup: arrange and reword only, kept for this session (backend utils/producerSceneRules.ts, utils/sceneOverlay.ts). */
  limited: boolean;
}

const LIMITED = LIMITED_LINE;

/** One line under the editor's bar while on air, and the producer's limits said up front. */
export function StudioBanner({ studio, sceneId, sceneName, saving }: { studio: StudioEditing; sceneId: string; sceneName: string; saving: boolean }) {
  if (!studio.onAir) {
    return studio.limited ? <p role="note" data-testid="studio-edit-limits" className="border-b border-[#E3E5E8] bg-[#F6F7F8] px-4 py-2 text-[13px] text-[#4A4E55]">{LIMITED}</p> : null;
  }
  const thisOne = sceneId === studio.onAirSceneId;
  return (
    <div role="status" data-testid="studio-edit-banner" className="flex min-h-11 items-center gap-3 border-b-2 border-black bg-[#F6F7F8] px-4 py-1.5 text-[13px]">
      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#FF3B1F] px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white"><Radio size={12} aria-hidden /> On air</span>
      {thisOne ? (
        <span className="min-w-0 flex-1 truncate">
          <span className="font-semibold">On air: changes wait for Send to air.</span>{' '}
          <span className="text-[#4A4E55]">{studio.pending ? `Viewers still see the earlier ${sceneName}.` : saving ? 'Saving your change…' : `Viewers see the latest ${sceneName}.`}</span>
        </span>
      ) : (
        <span className="min-w-0 flex-1 truncate text-[#4A4E55]">Viewers see {studio.onAirName ?? 'another scene'}. Changes to {sceneName} show when you switch to it.</span>
      )}
      {studio.limited && <span className="hidden shrink-0 text-[12px] text-[#4A4E55] xl:inline" title={LIMITED}>Move, resize, hide, reword only</span>}
      {thisOne && <button type="button" onClick={studio.onSend} disabled={!studio.pending} className={`${BTN_PRIMARY_SM} shrink-0 !px-3 !py-1 !text-[13px] disabled:opacity-40`}>Send to air</button>}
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
