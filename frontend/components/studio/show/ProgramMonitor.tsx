'use client';

import { memo, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { SceneRenderer } from '@/components/stage/SceneRenderer';
import { programScreen, programScreens, programTiles, type ProgramInput } from '@/components/stage/programTiles';
import { useMyTilePhoto } from '@/components/studio/TilePhoto';
import { usePhoneCameras } from '@/lib/phoneCamera/usePhoneCameras';
import { assetUrl } from '@/lib/stage/assets';
import type { Scene } from '@/lib/stage/scene';
import type { Brand } from '@/lib/stage/brand';
import { FOCUS } from '@/components/tape/ui';

/**
 * The Show panel's program monitor: what the stream shows right now, drawn by
 * the same SceneRenderer the stream page (app/egress) uses, with the live
 * graphics on top. Pattern: vMix and OBS keep Program on screen beside the
 * title controls, and StreamYard fires banners onto the canvas the host is
 * looking at, so a graphic is never fired blind. It can fold away to save
 * room (the stage may already show the program); folded, it draws nothing.
 */

export interface ProgramFeed extends ProgramInput {
  /** The on-air scene with the live show applied (useShowScene), or null when no setup is live. */
  scene: Scene | null;
  brand?: Brand;
  sources?: Map<string, MediaStream>;
}

function Picture({ feed }: { feed: ProgramFeed }) {
  const myPhoto = useMyTilePhoto();
  const { onStage, stageOrder, me, hostId, looks } = feed;
  const phones = usePhoneCameras();
  const tiles = useMemo(() => programTiles({ onStage, stageOrder, looks, hostId, me: { ...me, photo: me.photo ?? myPhoto } }, phones), [onStage, stageOrder, looks, hostId, me, myPhoto, phones]);
  const screen = useMemo(() => programScreen(onStage), [onStage]);
  const screens = useMemo(() => programScreens(onStage), [onStage]);
  return <SceneRenderer tiles={tiles} scene={feed.scene} asset={assetUrl} sources={feed.sources} screen={screen} screens={screens} brand={feed.brand} />;
}

export const ProgramMonitor = memo(function ProgramMonitor({ feed }: { feed: ProgramFeed }) {
  const [open, setOpen] = useState(true);
  if (!feed.scene) return null;
  return (
    <section aria-label="Program" className="space-y-2">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        className={`flex w-full items-center justify-between gap-2 rounded-full px-1 text-left text-[13px] font-semibold ${FOCUS}`}>
        <span className="flex items-center gap-2">
          <span className="rounded-full bg-black px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-white">Program</span>
          <span className="font-normal text-[#4A4E55]">{open ? 'What viewers see' : 'Preview folded'}</span>
        </span>
        <ChevronDown aria-hidden className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div data-testid="show-program" className="overflow-hidden rounded-[14px] border-[1.5px] border-black bg-[#111]">
          <Picture feed={feed} />
        </div>
      )}
    </section>
  );
});
