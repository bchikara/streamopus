'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { DEFAULT_TRANSITION, type Scene } from '@/lib/stage/scene';
import { DEFAULT_BRAND, type Brand } from '@/lib/stage/brand';
import { PackStinger } from './packArt/PackArt';

/**
 * Plays a scene's transition when the live scene changes (OBS: Cut, Fade,
 * Slide, Stinger). The outgoing scene stays drawn underneath until the new
 * one has fully arrived; a stinger video plays on top and the scenes swap at
 * its cut point. A show pack's stinger (`art`) is drawn by Cue instead of a
 * video, in the brand's colours. Edits to the same scene never animate.
 */

const KEYFRAMES = '@keyframes cue-fade-in{from{opacity:0}to{opacity:1}}@keyframes cue-slide-in{from{transform:translateX(100%)}to{transform:none}}@keyframes cue-slide-out{from{transform:none}to{transform:translateX(-100%)}}';

interface Shown { cur: Scene; prev: Scene | null; n: number; cutDone: boolean }

export function SceneTransition({ scene, render, asset, animate, brand = DEFAULT_BRAND }: { scene: Scene; render: (s: Scene) => ReactNode; asset: (src: string) => string; animate: boolean; brand?: Brand }) {
  const [shown, setShown] = useState<Shown>({ cur: scene, prev: null, n: 0, cutDone: true });
  const t = scene.transition ?? DEFAULT_TRANSITION;

  useEffect(() => {
    setShown((s) => {
      if (s.cur.id === scene.id) return { ...s, cur: scene };
      if (!animate || t.type === 'cut' || t.ms === 0) return { cur: scene, prev: null, n: s.n + 1, cutDone: true };
      return { cur: scene, prev: s.cur, n: s.n + 1, cutDone: t.type !== 'stinger' };
    });
  }, [scene, animate, t.type, t.ms]);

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
        <div className="absolute inset-0" style={{ animation: t.type === 'slide' ? `cue-slide-out ${t.ms}ms cubic-bezier(.2,.8,.2,1) both` : undefined, zIndex: shown.cutDone ? 0 : 1 }}>{render(shown.prev)}</div>
      )}
      {(shown.cutDone || !shown.prev) && <div key={shown.cur.id} className="absolute inset-0" style={{ animation: inAnim, zIndex: 1 }}>{render(shown.cur)}</div>}
      {moving && t.type === 'stinger' && t.art && <PackStinger art={t.art} ms={t.ms} brand={brand} playKey={shown.n} />}
      {moving && t.type === 'stinger' && !t.art && t.src && (
        <video key={`st-${shown.n}`} src={asset(t.src)} autoPlay playsInline className="absolute inset-0 z-10 h-full w-full object-cover" />
      )}
    </>
  );
}
