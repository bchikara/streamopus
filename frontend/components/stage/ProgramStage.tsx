'use client';

import type { Scene } from '@/lib/stage/scene';
import type { Brand } from '@/lib/stage/brand';
import { assetUrl } from '@/lib/stage/assets';
import { SceneRenderer } from './SceneRenderer';
import { programScreen, programTiles, type ProgramInput } from './programTiles';

/**
 * The stage shows the program: the on-air scene exactly as viewers get it
 * (StreamYard / Restream model: what you see is what goes out). Fitted to the
 * stage at 16:9 without cropping. The People view keeps the plain grid for
 * managing people.
 */
export function ProgramStage({ scene, brand, sources, ...input }: ProgramInput & { scene: Scene; brand?: Brand; sources?: Map<string, MediaStream> }) {
  return (
    <div className="grid h-full w-full place-items-center" style={{ containerType: 'size' }}>
      <div className="overflow-hidden rounded-[20px]" style={{ width: 'min(100cqw, calc(100cqh * 16 / 9))' }}>
        <SceneRenderer tiles={programTiles(input)} scene={scene} asset={assetUrl} sources={sources} screen={programScreen(input.onStage)} brand={brand} />
      </div>
    </div>
  );
}
