'use client';

import { useEffect, useRef } from 'react';

/**
 * A muted looping video that loads nothing until it comes near the viewport,
 * plays while visible and pauses when scrolled away. Below-the-fold demos
 * then cost no bandwidth or battery until someone actually reaches them.
 * `paused` lets a parent freeze it (e.g. a dropped connection in the demo).
 */
interface Props extends Omit<React.VideoHTMLAttributes<HTMLVideoElement>, 'autoPlay' | 'preload'> {
  paused?: boolean;
}

export function InViewVideo({ paused = false, children, ...rest }: Props) {
  const ref = useRef<HTMLVideoElement>(null);
  const visible = useRef(false);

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
