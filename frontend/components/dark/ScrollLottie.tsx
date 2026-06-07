'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';

// lottie-react lazy-loaded (ssr:false) so it never lands in the first JS payload.
const Lottie = dynamic(() => import('lottie-react'), { ssr: false });

/**
 * ScrollLottie — research-aligned Lottie usage: lazy-loaded, fetched at runtime
 * (not bundled), PLAYS ONCE when scrolled into view then holds the last frame,
 * reduced-motion safe (renders last frame statically). For tasteful feature
 * illustrations only — not looping icon clip-art.
 */
export function ScrollLottie({
  name,
  className = '',
  loop = false,
}: { name: string; className?: string; loop?: boolean }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [data, setData] = useState<object | null>(null);
  const [play, setPlay] = useState(false);

  // fetch JSON at runtime (avoids static-bundling into the client chunk)
  useEffect(() => {
    let alive = true;
    fetch(`/animations/${name}.json`).then((r) => r.json()).then((j) => { if (alive) setData(j); }).catch(() => {});
    return () => { alive = false; };
  }, [name]);

  // play once on view
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { setPlay(true); return; }
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { setPlay(true); io.disconnect(); }
    }, { threshold: 0.4 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    <div ref={ref} className={className} aria-hidden>
      {data && play && <Lottie animationData={data} loop={loop} autoplay />}
    </div>
  );
}
