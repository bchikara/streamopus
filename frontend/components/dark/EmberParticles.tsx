'use client';

import { useEffect, useRef } from 'react';

/**
 * EmberParticles — a sparse layer of warm embers drifting upward (canvas 2D,
 * additive blend, no deps). The "life" detail over the shader glow. Research
 * taste rules: very low count, low opacity, slow rise, burn-out fade — if you
 * can count them, there are too many. Auto-pauses offscreen + on hidden tab;
 * static scatter under prefers-reduced-motion.
 */
const RAMP = ['#FFC56B', '#FF8534', '#FF7A18', '#FF5A0A', '#FF3D00'];

interface P { x: number; y: number; r: number; vy: number; sway: number; seed: number; alpha: number; color: string; }

export function EmberParticles({ className = '' }: { className?: string }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    const ctx = c.getContext('2d'); if (!ctx) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    let W = 0, H = 0;
    const resize = () => {
      W = c.clientWidth; H = c.clientHeight;
      c.width = W * dpr; c.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const ro = new ResizeObserver(resize); ro.observe(c); resize();

    const count = Math.min(Math.round(W / 40), W < 680 ? 14 : 36);
    const make = (atBottom: boolean): P => ({
      x: Math.random() * W,
      y: atBottom ? H - Math.random() * H * 0.2 : Math.random() * H,
      r: 0.6 + Math.random() * 1.4,
      vy: 0.15 + Math.random() * 0.35,
      sway: 0.4 + Math.random() * 0.8,
      seed: Math.random() * 1000,
      alpha: 0.15 + Math.random() * 0.4,
      color: RAMP[Math.floor(Math.random() * RAMP.length)],
    });
    const ps: P[] = Array.from({ length: count }, () => make(false));

    const sprite = (p: P) => {
      // life fade: full at bottom, burn out over the last 35% of travel
      const life = p.y / H;
      const fade = life > 0.35 ? 1 : life / 0.35;
      const a = p.alpha * fade;
      const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 3);
      grad.addColorStop(0, p.color);
      grad.addColorStop(1, 'transparent');
      ctx.globalAlpha = a;
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * 3, 0, Math.PI * 2);
      ctx.fill();
    };

    let raf = 0; let running = true; const t0 = performance.now();
    const frame = (now: number) => {
      const t = now - t0;
      ctx.clearRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'lighter';
      for (const p of ps) {
        if (!reduce) {
          p.y -= p.vy;
          p.x += Math.sin(t * 0.0006 + p.seed) * 0.15 * p.sway;
          if (p.y < -10) Object.assign(p, make(true)); // recycle at bottom
        }
        sprite(p);
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      if (running && !reduce) raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    const io = new IntersectionObserver(([e]) => {
      running = e.isIntersecting;
      if (running && !reduce) raf = requestAnimationFrame(frame);
    });
    io.observe(c);
    const onVis = () => { running = !document.hidden; if (running && !reduce) raf = requestAnimationFrame(frame); };
    document.addEventListener('visibilitychange', onVis);

    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', onVis); };
  }, []);

  return <canvas ref={ref} aria-hidden className={`pointer-events-none absolute inset-0 h-full w-full ${className}`} />;
}
