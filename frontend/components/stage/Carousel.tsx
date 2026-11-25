'use client';

import { useEffect, useState } from 'react';
import { carouselAt, carouselNext, isVideoSrc, type CarouselFrame, type CarouselTransition } from '@/lib/stage/carousel';

/**
 * The slideshow source as a media carousel (Streamlabs' Media Share rotation,
 * OBS's Image Slide Show with its fade and slide transitions): images and
 * short silent videos, each for the set seconds, with a transition. Which
 * item is up is read from the clock (lib/stage/carousel.ts), so every
 * renderer shows the same one; frames are drawn only during a transition.
 */

/** The carousel's state, redrawn on animation frames during a transition and once per change otherwise. */
export function useCarouselFrame(n: number, seconds: number, epoch: number, kind: CarouselTransition, active = true): CarouselFrame {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active || n < 2) return;
    let raf = 0;
    let timer = 0;
    const step = () => {
      const t = Date.now();
      setNow(t);
      if (carouselAt(n, seconds, t, epoch, kind).prev !== null) { raf = requestAnimationFrame(step); return; }
      timer = window.setTimeout(() => { raf = requestAnimationFrame(step); }, Math.max(0, carouselNext(n, seconds, t, epoch, kind) - t));
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); window.clearTimeout(timer); };
  }, [n, seconds, epoch, kind, active]);
  return carouselAt(n, seconds, now, epoch, kind);
}

function Item({ src, fit }: { src: string; fit: string }) {
  const style = { objectFit: fit as 'contain' };
  // Silent and looping: a short clip fills its turn, sound stays with the mixer's own sources.
  if (isVideoSrc(src)) return <video src={src} autoPlay muted loop playsInline className="h-full w-full" style={style} />;
  // eslint-disable-next-line @next/next/no-img-element -- exact file, also inside egress
  return <img src={src} alt="" className="h-full w-full" style={style} />;
}

const ease = (x: number) => 1 - (1 - x) ** 3;

function enterStyle(kind: CarouselTransition, p: number): React.CSSProperties {
  const e = ease(p);
  if (kind === 'fade') return { opacity: e };
  if (kind === 'slide') return { transform: `translateX(${((1 - e) * 100).toFixed(2)}%)` };
  if (kind === 'wipe') return { clipPath: `inset(0 ${((1 - e) * 100).toFixed(2)}% 0 0)` };
  return {};
}

const leaveStyle = (kind: CarouselTransition, p: number): React.CSSProperties => (kind === 'slide' ? { transform: `translateX(${(-ease(p) * 100).toFixed(2)}%)` } : {});

export function Carousel({ srcs, seconds, fit, asset, transition, epoch }: { srcs: string[]; seconds: number; fit: string; asset: (s: string) => string; transition: CarouselTransition; epoch: number }) {
  const f = useCarouselFrame(srcs.length, seconds, epoch, transition);
  if (!srcs.length) return null;
  // Keyed by time slot: the item coming in keeps its element when it settles, so a video is not restarted.
  const shown = f.prev !== null ? [{ i: f.prev, slot: f.slot - 1, style: leaveStyle(transition, f.p) }, { i: f.index, slot: f.slot, style: enterStyle(transition, f.p) }] : [{ i: f.index, slot: f.slot, style: {} }];
  return (
    <div className="relative h-full w-full overflow-hidden" data-carousel-index={f.index}>
      {shown.map((s) => <div key={s.slot} className="absolute inset-0" style={s.style}><Item src={asset(srcs[s.i])} fit={fit} /></div>)}
    </div>
  );
}

/** The picture the host picked live (click to advance), or the whole list on a timer. */
export function SlideshowView({ srcs, seconds, fit, asset, click, index, transition, epoch }: { srcs: string[]; seconds: number; fit: string; asset: (s: string) => string; click: boolean; index: number; transition: CarouselTransition; epoch: number }) {
  if (!srcs.length) return null;
  if (!click) return <Carousel srcs={srcs} seconds={seconds} fit={fit} asset={asset} transition={transition} epoch={epoch} />;
  const i = Math.max(0, Math.min(srcs.length - 1, index));
  return <div key={i} className="relative h-full w-full"><Item src={asset(srcs[i])} fit={fit} /></div>;
}
