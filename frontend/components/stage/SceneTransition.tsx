'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { DEFAULT_TRANSITION, type Scene } from '@/lib/stage/scene';
import { DEFAULT_BRAND, type Brand } from '@/lib/stage/brand';
import { PackStinger } from './packArt/PackArt';
import { useCalmMotion } from '@/lib/a11y/useCalmMotion';

/**
 * Plays a scene's transition when the live scene changes (OBS: Cut, Fade,
 * Slide, Stinger). The outgoing scene stays drawn underneath until the new
 * one has fully arrived; a stinger video plays on top and the scenes swap at
 * its cut point. A show pack's stinger (`art`) is drawn by Cue instead of a
 * video, in the brand's colours. Edits to the same scene never animate, but a
 * scene restyled with another show pack plays the new pack's stinger, like a
 * scene switch (docs/THEME_PACKS.md 4.2): the outgoing look keeps its own
 * brand until the cut, so the swap happens under the cover.
 *
 * Reduced motion (system or Settings): a preview in the app cuts instead of
 * playing a fade, slide or stinger (docs/ACCESSIBILITY.md). The stream output
 * (`output`, the egress renderer) always plays the real transition.
 *
 * A cut keeps the drawn scene's element (`k` stays): the layers of the new
 * scene are matched to the old ones by what they show (LayerStage keys a
 * camera, screen, people grid or browser source by its source), so a camera
 * on both scenes keeps its <video> and never goes black. OBS keeps a source
 * running across scenes the same way. Only an animated transition draws the
 * incoming scene fresh, over the outgoing one, so no blank frame shows.
 */

const KEYFRAMES = '@keyframes cue-fade-in{from{opacity:0}to{opacity:1}}@keyframes cue-slide-in{from{transform:translateX(100%)}to{transform:none}}@keyframes cue-slide-out{from{transform:none}to{transform:translateX(-100%)}}';

interface Shown { cur: Scene; prev: Scene | null; n: number; cutDone: boolean; brand: Brand; prevBrand: Brand; /** The incoming scene's element key: changes only for an animated transition. */ k: number }

/** Which scene and which pack look: a change of either is a transition. */
const lookKey = (s: Scene) => `${s.id}|${s.pack?.id ?? ''}`;

export function SceneTransition({ scene, render, asset, animate: wanted, brand = DEFAULT_BRAND, output = false }: { scene: Scene; render: (s: Scene, brand: Brand) => ReactNode; asset: (src: string) => string; animate: boolean; brand?: Brand; output?: boolean }) {
  const calm = useCalmMotion();
  const animate = wanted && (output || !calm);
  const [shown, setShown] = useState<Shown>({ cur: scene, prev: null, n: 0, cutDone: true, brand, prevBrand: brand, k: 0 });
  const t = scene.transition ?? DEFAULT_TRANSITION;

  useEffect(() => {
    setShown((s) => {
      if (lookKey(s.cur) === lookKey(scene)) return { ...s, cur: scene, brand, prevBrand: s.prev ? s.prevBrand : brand };
      if (!animate || t.type === 'cut' || t.ms === 0) return { cur: scene, prev: null, n: s.n + 1, cutDone: true, brand, prevBrand: brand, k: s.k };
      return { cur: scene, prev: s.cur, n: s.n + 1, cutDone: t.type !== 'stinger', brand, prevBrand: s.brand, k: s.k + 1 };
    });
  }, [scene, animate, t.type, t.ms, brand]);

  useEffect(() => {
    if (!shown.prev) return;
    const stinger = t.type === 'stinger';
    const ids: number[] = [];
    if (stinger) ids.push(window.setTimeout(() => setShown((s) => ({ ...s, cutDone: true })), t.cutAt));
    ids.push(window.setTimeout(() => setShown((s) => ({ ...s, prev: null, cutDone: true })), stinger ? Math.max(t.cutAt, t.ms) : t.ms));
    return () => ids.forEach(window.clearTimeout);
  }, [shown.n, shown.prev, t.type, t.ms, t.cutAt]);

  const moving = shown.prev !== null;
  const inAnim = moving && t.type === 'fade' ? `cue-fade-in ${t.ms}ms ease both` : moving && t.type === 'slide' ? `cue-slide-in ${t.ms}ms cubic-bezier(.2,.8,.2,1) both` : undefined;
  return (
    <>
      <style>{KEYFRAMES}</style>
      {shown.prev && (
        <div className="absolute inset-0" style={{ animation: t.type === 'slide' ? `cue-slide-out ${t.ms}ms cubic-bezier(.2,.8,.2,1) both` : undefined, zIndex: shown.cutDone ? 0 : 1 }}>{render(shown.prev, shown.prevBrand)}</div>
      )}
      {(shown.cutDone || !shown.prev) && <div key={shown.k} data-look={shown.cur.pack?.id ?? ''} className="absolute inset-0" style={{ animation: inAnim, zIndex: 1 }}>{render(shown.cur, brand)}</div>}
      {moving && t.type === 'stinger' && t.art && <span data-stinger={t.art} data-stinger-play={shown.n} className="contents"><PackStinger art={t.art} ms={t.ms} brand={brand} playKey={shown.n} /></span>}
      {moving && t.type === 'stinger' && !t.art && t.src && (
        <video key={`st-${shown.n}`} src={asset(t.src)} autoPlay playsInline className="absolute inset-0 z-10 h-full w-full object-cover" />
      )}
    </>
  );
}
