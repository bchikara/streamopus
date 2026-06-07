'use client';

import { useEffect, useRef } from 'react';

/**
 * WaveMeter — a continuously animating audio level meter (canvas 2D + rAF, the
 * one motion piece that must NOT be DOM). Synthesizes an alive idle waveform
 * (summed sines + noise, lerped) for the landing mockup. Lime bars on dark.
 * Auto-pauses offscreen/hidden; static frame under reduced-motion.
 */
export function WaveMeter({
  bars = 18,
  height = 22,
  color = '#C7F000',
  className = '',
}: { bars?: number; height?: number; color?: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const ctx = c.getContext('2d'); if (!ctx) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    let W = 0, H = 0;
    const resize = () => {
      W = c.clientWidth; H = c.clientHeight;
      c.width = W * dpr; c.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const ro = new ResizeObserver(resize); ro.observe(c); resize();

    const levels = new Array(bars).fill(0.3);
    const gap = 3;
    const draw = (t: number) => {
      ctx.clearRect(0, 0, W, H);
      const bw = (W - gap * (bars - 1)) / bars;
      for (let i = 0; i < bars; i++) {
        // synth target: summed sines per-bar + slight noise
        const target = reduce
          ? 0.35 + 0.4 * Math.abs(Math.sin(i * 0.7))
          : 0.25 + 0.5 * Math.abs(Math.sin(t * 0.0021 + i * 0.55)) + 0.2 * Math.abs(Math.sin(t * 0.0049 + i));
        // lerp toward target (eased, not jittery)
        levels[i] += (Math.min(1, target) - levels[i]) * 0.18;
        const h = Math.max(2, levels[i] * H);
        const x = i * (bw + gap);
        ctx.globalAlpha = 0.5 + levels[i] * 0.5;
        ctx.fillStyle = color;
        // rounded bar
        const r = Math.min(bw / 2, 1.5);
        ctx.beginPath();
        ctx.roundRect(x, H - h, bw, h, r);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    let raf = 0; let running = true; const t0 = performance.now();
    const frame = (now: number) => { draw(now - t0); if (running && !reduce) raf = requestAnimationFrame(frame); };
    raf = requestAnimationFrame(frame);
    if (reduce) draw(0);

    const io = new IntersectionObserver(([e]) => { running = e.isIntersecting; if (running && !reduce) raf = requestAnimationFrame(frame); });
    io.observe(c);
    const onVis = () => { running = !document.hidden; if (running && !reduce) raf = requestAnimationFrame(frame); };
    document.addEventListener('visibilitychange', onVis);

    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', onVis); };
  }, [bars, color]);

  return <canvas ref={ref} aria-hidden className={className} style={{ height, width: '100%' }} />;
}
