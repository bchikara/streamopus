'use client';

import { useEffect, useRef, useState } from 'react';
import Lottie, { type LottieRefCurrentProps } from 'lottie-react';

/**
 * LottieArt — loads an animation from /public/animations by name at runtime
 * (so we don't static-bundle all 27). Plays on view; pauses offscreen.
 */
export function LottieArt({
  name,
  className = '',
  loop = true,
  speed = 1,
}: {
  name: string;
  className?: string;
  loop?: boolean;
  speed?: number;
}) {
  const [data, setData] = useState<object | null>(null);
  const ref = useRef<LottieRefCurrentProps | null>(null);

  useEffect(() => {
    let alive = true;
    fetch(`/animations/${name}.json`)
      .then((r) => r.json())
      .then((j) => { if (alive) setData(j); })
      .catch(() => {});
    return () => { alive = false; };
  }, [name]);

  useEffect(() => {
    if (data && ref.current) ref.current.setSpeed(speed);
  }, [data, speed]);

  if (!data) return <div className={className} aria-hidden />;
  return (
    <Lottie
      lottieRef={ref}
      animationData={data}
      loop={loop}
      autoplay
      className={className}
      aria-hidden
    />
  );
}
