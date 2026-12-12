'use client';

import { memo, useMemo, type ReactNode } from 'react';

import { sourceKey, type Scene } from '@/lib/stage/scene';
import type { Brand } from '@/lib/stage/brand';
import { assetUrl } from '@/lib/stage/assets';
import { SceneRenderer } from './SceneRenderer';
import { useMyTilePhoto } from '@/components/studio/TilePhoto';
import { programScreen, programScreens, programTiles, type ProgramInput } from './programTiles';
import { usePhoneCameras } from '@/lib/phoneCamera/usePhoneCameras';

/**
 * The stage shows the program: the on-air scene exactly as viewers get it
 * (StreamYard / Restream model: what you see is what goes out). Fitted to the
 * stage at 16:9 without cropping. The People view keeps the plain grid for
 * managing people.
 */
const NO_FAILED: string[] = [];

type ProgramStageProps = ProgramInput & { scene: Scene; brand?: Brand; sources?: Map<string, MediaStream>; failed?: string[]; /** The host's camera while turned off: its scene layers are hidden. */ cameraOffDevice?: string | null; /** Drawn over the program at its exact size (marks while presenting). */ overlay?: ReactNode };

/** Memoized; the tiles are rebuilt only when what they are made from changes, so SceneRenderer's memo holds. */
export const ProgramStage = memo(function ProgramStage({ scene, brand, sources, failed = NO_FAILED, cameraOffDevice = null, overlay, onStage, stageOrder, looks, me, hostId }: ProgramStageProps) {
  // A device this computer cannot open draws nothing; say which one so a black frame is never a mystery (OBS shows the same).
  const myPhoto = useMyTilePhoto();
  const phones = usePhoneCameras();
  const tiles = useMemo(() => programTiles({ onStage, stageOrder, looks, hostId, me: { ...me, photo: me.photo ?? myPhoto } }, phones), [onStage, stageOrder, looks, hostId, me, myPhoto, phones]);
  const screen = useMemo(() => programScreen(onStage), [onStage]);
  const screens = useMemo(() => programScreens(onStage), [onStage]);
  const missing = Array.from(new Set(scene.layers.filter((l) => l.visible && failed.includes(sourceKey(l) ?? '')).map((l) => l.name)));
  const hidden = cameraOffDevice ? Array.from(new Set(scene.layers.filter((l) => l.visible && (sourceKey(l) ?? '').startsWith(`camera:${cameraOffDevice}`)).map((l) => l.name))) : [];
  return (
    <div className="grid h-full w-full place-items-center" style={{ containerType: 'size' }}>
      <div className="relative overflow-hidden rounded-[20px]" style={{ width: 'min(100cqw, calc(100cqh * 16 / 9))' }}>
        <SceneRenderer tiles={tiles} scene={scene} asset={assetUrl} sources={sources} screen={screen} screens={screens} brand={brand} />
        {overlay}
        {hidden.length > 0 && missing.length === 0 && (
          <p role="status" className="absolute bottom-3 left-1/2 max-w-[90%] -translate-x-1/2 rounded-full bg-white px-4 py-2 text-center text-[13px] font-medium text-black shadow-[0_2px_0_0_#000]">
            Your camera is off, so {hidden.join(', ')} {hidden.length === 1 ? 'is' : 'are'} hidden in this scene.
          </p>
        )}
        {missing.length > 0 && (
          <p role="status" className="absolute bottom-3 left-1/2 max-w-[90%] -translate-x-1/2 rounded-full bg-white px-4 py-2 text-center text-[13px] font-medium text-black shadow-[0_2px_0_0_#000]">
            {missing.join(', ')} {missing.length === 1 ? 'is' : 'are'} not connected to this computer. Plug {missing.length === 1 ? 'it' : 'them'} in, or pick another device in Scenes.
          </p>
        )}
      </div>
    </div>
  );
});
