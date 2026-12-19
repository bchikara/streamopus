'use client';

import type { ComponentType, CSSProperties, ReactNode } from 'react';
import type { Layer } from '@/lib/stage/scene';

/**
 * Shared parts for show pack art (docs/THEME_PACKS.md): the colours a piece
 * gets (already resolved from the brand), the set every pack fills, and small
 * helpers. Art only reads these colours, so every palette and a creator's own
 * brand recolour it. Loops animate transform and opacity only.
 */

export interface ArtColors { accent: string; primary: string; background: string; surface: string; text: string; heading: string; body: string }
export interface ArtProps { c: ArtColors; p: Layer['props'] }

/** Everything one pack draws: four scene pieces, the lower third and moment style, and the stinger. */
export interface PackArtSet {
  keyframes: string;
  Sky: ComponentType<{ c: ArtColors; night: boolean }>;
  Frame: ComponentType<{ c: ArtColors }>;
  Sign: ComponentType<ArtProps>;
  Bar: ComponentType<ArtProps>;
  LowerThird: ComponentType<ArtProps>;
  Moment: ComponentType<ArtProps>;
  Stinger: ComponentType<{ c: ArtColors; ms: number }>;
}

export const mix = (a: string, b: string, pct: number) => `color-mix(in srgb, ${a} ${pct}%, ${b})`;

/** A seeded pseudo-random sequence, so procedural art is the same in every renderer and every frame. */
export function seeded(seed: number) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

/** A layer prop as text, with a fallback. */
export const word = (v: unknown, d = '') => String(v || d);
/** A layer's size in canvas units, with a fallback. */
export const sizeOf = (p: Layer['props'], d: number) => Number(p.size) || d;

/** Keyframes for a band that crosses the canvas: in by `inAt` percent, holds, leaves from `outAt`. */
export function crossKeyframes(name: string, inAt: number, outAt: number, from: string, to: string, extra = ''): string {
  return `@keyframes ${name}{0%{transform:${from} ${extra}}${inAt}%{transform:translate(0,0) ${extra}}${outAt}%{transform:translate(0,0) ${extra}}100%{transform:${to} ${extra}}}`;
}

const svgUrl = (svg: string) => `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;

/**
 * An ink brush stroke as an SVG path in a 1000x100 box: ragged top and
 * bottom edges, a tapered start and dry-brush gaps toward the end. Seeded,
 * so every renderer draws the same stroke.
 */
function brushSvg(seed: number, vertical: boolean): string {
  const r = seeded(seed);
  const top: string[] = [], bottom: string[] = [];
  for (let x = 0; x <= 1000; x += 20) {
    const k = Math.min(1, x / 90, (1000 - x) / 40 + 0.35);
    top.push(`${x} ${(50 - k * (42 - r() * 7)).toFixed(1)}`);
    bottom.push(`${x} ${(50 + k * (42 - r() * 7)).toFixed(1)}`);
  }
  const shape = `M${top.join(' L')} L${bottom.reverse().join(' L')} Z`;
  const gaps = Array.from({ length: 7 }, () => {
    const x = 720 + r() * 240, y = 12 + r() * 76, w = 40 + r() * 140, h = 0.6 + r() * 1.6;
    return `<rect x='${x.toFixed(0)}' y='${y.toFixed(1)}' width='${w.toFixed(0)}' height='${h.toFixed(1)}' fill='black'/>`;
  }).join('');
  const body = `<defs><mask id='m'><rect width='1000' height='100' fill='white'/>${gaps}</mask></defs><path d='${shape}' fill='white' mask='url(#m)'/>`;
  return vertical
    ? `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 1000' preserveAspectRatio='none'><g transform='translate(100 0) rotate(90)'>${body}</g></svg>`
    : `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1000 100' preserveAspectRatio='none'>${body}</svg>`;
}

/** An ink splash: a lumpy blob with a few drops thrown off it, in a 200x100 box. */
function splashSvg(seed: number): string {
  const r = seeded(seed);
  const n = 22;
  const pts = Array.from({ length: n }, (_, i) => {
    const a = (Math.PI * 2 * i) / n, rad = 0.8 + r() * 0.2;
    return [100 + Math.cos(a) * 88 * rad, 50 + Math.sin(a) * 40 * rad];
  });
  // Smooth curves through the midpoints, so the blob reads as wet ink, not a star.
  const mid = (i: number) => { const [x0, y0] = pts[i % n], [x1, y1] = pts[(i + 1) % n]; return `${((x0 + x1) / 2).toFixed(1)} ${((y0 + y1) / 2).toFixed(1)}`; };
  const d = `M${mid(0)} ${pts.map((_, i) => `Q${pts[(i + 1) % n][0].toFixed(1)} ${pts[(i + 1) % n][1].toFixed(1)} ${mid(i + 1)}`).join(' ')} Z`;
  const drops = Array.from({ length: 6 }, () => `<circle cx='${(10 + r() * 180).toFixed(0)}' cy='${(r() > 0.5 ? 4 + r() * 6 : 90 + r() * 6).toFixed(0)}' r='${(1.5 + r() * 3).toFixed(1)}' fill='white'/>`).join('');
  return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 100' preserveAspectRatio='none'><path d='${d}' fill='white'/>${drops}</svg>`;
}

const MASKS = new Map<string, string>();
const maskOf = (key: string, make: () => string) => { let m = MASKS.get(key); if (!m) { m = svgUrl(make()); MASKS.set(key, m); } return m; };
const masked = (mask: string): CSSProperties => ({ WebkitMaskImage: mask, maskImage: mask, WebkitMaskSize: '100% 100%', maskSize: '100% 100%', WebkitMaskRepeat: 'no-repeat', maskRepeat: 'no-repeat' });
export type InkShape = 'brush' | 'vbrush' | 'splash';

/** A box filled with `color` and cut to an ink brush stroke (or a splash). Static: the mask never moves, so every frame matches. */
export function Ink({ color, seed = 1, shape = 'brush', className = 'absolute inset-0', style }: { color: string; seed?: number; shape?: InkShape; className?: string; style?: CSSProperties }) {
  const mask = maskOf(`${shape}-${seed}`, () => (shape === 'splash' ? splashSvg(seed) : brushSvg(seed, shape === 'vbrush')));
  return <span className={className} style={{ background: color, ...masked(mask), ...style }} />;
}

/** Children on top of an ink shape. */
export function OnInk({ color, seed, shape, className, style, children }: { color: string; seed?: number; shape?: InkShape; className?: string; style?: CSSProperties; children?: ReactNode }) {
  return <div className={className} style={style}><Ink color={color} seed={seed} shape={shape} />{children}</div>;
}

/** The calm vignette most backgrounds end with, so centred words always read. */
export const Vignette = ({ strength = 0.45 }: { strength?: number }) => (
  <div className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,${strength}) 100%)` }} />
);
