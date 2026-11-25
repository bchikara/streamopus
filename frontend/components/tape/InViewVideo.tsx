'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * A muted looping video that loads nothing until it comes near the viewport,
 * plays while visible and pauses when scrolled away. Below-the-fold demos
 * then cost no bandwidth or battery until someone actually reaches them.
 * `paused` lets a parent freeze it (e.g. a dropped connection in the demo).
 */
interface Props extends Omit<React.VideoHTMLAttributes<HTMLVideoElement>, 'autoPlay' | 'preload'> {
  paused?: boolean;
}

/** System or in-app "reduce motion" (lib/prefs/motion.ts): the demo stays on its poster frame. */
function lessMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.classList.contains('reduce-motion');
}

export function InViewVideo({ paused: pausedProp = false, children, ...rest }: Props) {
  const ref = useRef<HTMLVideoElement>(null);
  const visible = useRef(false);
  const [still, setStill] = useState(false);
  useEffect(() => { setStill(lessMotion()); }, []);
  const paused = pausedProp || still;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => {
      visible.current = entry.isIntersecting;
      if (entry.isIntersecting && !paused) el.play().catch(() => undefined);
      else el.pause();
    }, { rootMargin: '200px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [paused]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (paused) el.pause();
    else if (visible.current) el.play().catch(() => undefined);
  }, [paused]);

  return (
    <video ref={ref} muted loop playsInline preload="none" {...rest}>
      {children}
    </video>
  );
}
