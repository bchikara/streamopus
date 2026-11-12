'use client';

import { SceneRenderer } from '@/components/stage/SceneRenderer';
import { assetUrl } from '@/lib/stage/assets';
import type { Scene } from '@/lib/stage/scene';
import { sample } from './EditorCanvas';
import { useBrand } from './ColorField';

/**
 * The scene's 9:16 version next to the canvas (Streamlabs dual output shows
 * the vertical canvas beside the horizontal one). It follows the landscape
 * scene automatically (lib/stage/vertical.ts): people in the phone-safe area,
 * titles clear of the app's buttons. The dashed bands mark where TikTok,
 * Reels and Shorts draw their own UI.
 */
export function VerticalPreview({ scene, scenes, people, sources }: { scene: Scene; scenes: Scene[]; people: number; sources: Map<string, MediaStream> }) {
  return (
    <aside aria-label="Vertical 9:16 preview" className="flex w-[220px] shrink-0 flex-col gap-2 overflow-y-auto border-l border-[#E3E5E8] bg-[#F7F8F9] p-3">
      <p className="text-[12px] font-semibold text-black">Vertical 9:16</p>
      <div className="relative overflow-hidden rounded-[6px] bg-[#121316] shadow-[0_0_0_1px_rgba(0,0,0,0.08)]">
        <SceneRenderer tiles={sample(people)} scene={scene} mode="edit" asset={assetUrl} sources={sources} scenes={scenes} format="portrait" brand={useBrand()} />
        <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 border-b border-dashed border-white/40" style={{ height: '13%' }} />
        <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 border-t border-dashed border-white/40" style={{ height: '25%' }} />
      </div>
      {people >= 3 && scene.layers.some((l) => l.type === 'grid' && l.visible && (l.props.layout ?? 'auto') === 'auto') && (
        <p role="note" className="rounded-[6px] bg-[#FFF7D6] px-2 py-1.5 text-[12px] leading-snug text-[#5C4A00]">With {people} people every face is small on a phone. Spotlight keeps one person big (people source, Layout).</p>
      )}
      <p className="text-[12px] leading-snug text-[#6B6F76]">Follows this scene automatically. Dashed areas are covered by the app&apos;s own buttons and captions. Destinations set to 9:16 get this picture.</p>
    </aside>
  );
}
