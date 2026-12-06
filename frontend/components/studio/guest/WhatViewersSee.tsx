'use client';

import { useEffect, useMemo, useRef } from 'react';
import { Eye } from 'lucide-react';
import type { Room } from 'livekit-client';
import { ProgramStage } from '@/components/stage/ProgramStage';
import { useMomentCue, useShowScene } from '@/lib/stage/useShow';
import { useRemoteSceneSources } from '@/lib/stage/useRemoteSceneSources';
import type { StudioParticipant } from '@/contexts/studioTypes';
import { FOCUS } from '@/components/tape/ui';
import { onStageOf, showsPeople, silentScene } from './viewerFeed';
import type { ViewerFeed } from './useViewerFeed';

/**
 * A guest's optional "What viewers see" (Ecamm Live's Interview Mode offers
 * guests the program feed; StreamYard and Riverside show plain tiles). Plain
 * tiles stay the default; this switch appears only while a composed program
 * goes out. The view draws the on-air scene with the show on top, exactly as
 * the stream renderer does, from the same room metadata, so it is not behind
 * the stream. Read-only (no seat or scene controls) and silent: the guest
 * already hears everyone directly.
 */

const PILL = `inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black px-3 py-1 text-[13px] font-medium shadow-[0_2px_0_0_#000] ${FOCUS}`;

export function ViewerToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onToggle} className={`${PILL} ${on ? 'bg-black text-white' : 'bg-white text-black hover:bg-[#F6F7F8]'}`}>
      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
      What viewers see
    </button>
  );
}

interface ViewerProgramProps {
  feed: ViewerFeed;
  room: Room | null;
  getRoom: () => Room | null;
  watchSceneSources: (identity: string | null) => void;
  participants: Map<string, StudioParticipant>;
  me: { id: string; name: string; stream: MediaStream | null; cameraOn: boolean };
}

export function ViewerProgram({ feed, room, getRoom, watchSceneSources, participants, me }: ViewerProgramProps) {
  const { meta, offset } = feed;
  const moment = useMomentCue(room);
  const quiet = useMemo(() => (meta.scene ? silentScene(meta.scene) : null), [meta.scene]);
  const scene = useShowScene(quiet, meta.show, offset, moment);
  const sources = useRemoteSceneSources({ getRoom, watch: watchSceneSources, hostId: meta.host, enabled: true });
  const onStage = useMemo(() => onStageOf(participants, meta.stage), [participants, meta.stage]);
  const box = useSilentMedia();
  return (
    <div ref={box} className="relative min-h-0 flex-1" aria-label="What viewers see">
      {scene && <ProgramStage
        scene={scene} brand={meta.brand ?? undefined} sources={sources}
        onStage={onStage} stageOrder={meta.order} looks={meta.looks} hostId={meta.host}
        me={{ ...me, onStage: meta.stage.includes(me.id) }}
      />}
      <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/70 px-3 py-1 text-[12px] font-medium text-white">What viewers see</span>
    </div>
  );
}

/**
 * "Viewers see: Be right back": one calm line while the scene on air shows no
 * people, so a guest never keeps talking to viewers who see a holding card
 * (Ecamm's Interview Mode shows guests the program; this is the one fact of
 * it a guest needs). Gone the moment a scene with people comes back.
 */
export function ViewersSeeLine({ feed, quiet = false }: { feed: ViewerFeed; /** Another notice holds the top slot (recording just started): wait for it. */ quiet?: boolean }) {
  const scene = feed.meta.scene;
  if (quiet || !feed.available || !scene || showsPeople(scene)) return null;
  return (
    <p role="status" aria-live="polite" data-testid="guest-viewers-see"
      className="pointer-events-none absolute left-1/2 top-3 z-20 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3.5 py-1.5 text-[13px] shadow-[0_3px_0_0_#000] max-sm:top-[60px]">
      <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate"><span className="font-semibold">Viewers see: {scene.name}</span><span className="text-[#4A4E55]"> · you&apos;re not in the picture</span></span>
    </p>
  );
}

/** Mutes anything that could still play inside (a scene transition's stinger video), not only the layers. */
function useSilentMedia() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const hush = () => el.querySelectorAll('audio, video').forEach((m) => { (m as HTMLMediaElement).muted = true; });
    hush();
    const watch = new MutationObserver(hush);
    watch.observe(el, { childList: true, subtree: true });
    const onPlay = (e: Event) => { if (e.target instanceof HTMLMediaElement && !e.target.muted) e.target.muted = true; };
    el.addEventListener('play', onPlay, true);
    el.addEventListener('volumechange', onPlay, true);
    return () => { watch.disconnect(); el.removeEventListener('play', onPlay, true); el.removeEventListener('volumechange', onPlay, true); };
  }, []);
  return ref;
}
