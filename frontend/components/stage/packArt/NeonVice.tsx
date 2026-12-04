'use client';

import type { CSSProperties } from 'react';
import type { Layer } from '@/lib/stage/scene';

/**
 * "Neon Vice", Cue's retro-city show pack (docs/THEME_PACKS.md): a sunset
 * over a lit skyline, a perspective grid, glass panels with neon tubes.
 * Original, procedural art: no game names, logos, characters, UI, fonts or
 * music. Every colour comes from the layer's props, which the renderer has
 * already resolved from brand tokens, so the whole pack recolours with the
 * brand. Sizes are in canvas units (cqw). Loops animate transform and
 * opacity only (the owner's pack rules) and stop under reduced motion in the
 * studio; the stream renderer keeps them.
 */

import type { ArtColors } from './kit';

const mix = (a: string, b: string, pct: number) => `color-mix(in srgb, ${a} ${pct}%, ${b})`;
/** The warm half of the sun: the accent pulled toward a fixed gold, so it follows the brand. */
const sunWarm = (c: ArtColors) => mix(c.accent, '#FFD166', 25);

export const NV_KEYFRAMES = [
  '@keyframes nv-grid{from{transform:translateY(0)}to{transform:translateY(50%)}}',
  '@keyframes nv-breathe{0%,100%{transform:scale(1)}50%{transform:scale(1.02)}}',
  '@keyframes nv-strike{0%{opacity:0}8%{opacity:1}12%{opacity:.25}18%{opacity:1}24%{opacity:.5}30%,100%{opacity:1}}',
  '@keyframes nv-hum{0%,100%{opacity:1}50%{opacity:.82}}',
  '@keyframes nv-twinkle{0%,100%{opacity:.2}50%{opacity:1}}',
  '@keyframes nv-sway{0%,100%{transform:rotate(-1.2deg)}50%{transform:rotate(1.2deg)}}',
  '@media (prefers-reduced-motion: reduce){.nv-loop{animation:none!important}}',
].join('');

/** A seeded pseudo-random sequence, so the skyline is the same in every renderer and every frame. */
function seeded(seed: number) {
  let s = seed;
  return () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646; };
}

/** Building blocks along the horizon: x, width and height in a 1000x200 box. */
const SKYLINE = (() => {
  const r = seeded(7);
  const out: Array<{ x: number; w: number; h: number; sign: boolean }> = [];
  for (let x = 0; x < 1000;) {
    const w = 18 + Math.round(r() * 42);
    const mid = Math.abs(x + w / 2 - 500) / 500;
    out.push({ x, w, h: Math.round(30 + r() * 120 * (1 - mid * 0.55)), sign: r() > 0.8 });
    x += w + Math.round(r() * 6);
  }
  return out;
})();

function Skyline({ c }: { c: ArtColors }) {
  return (
    <svg viewBox="0 0 1000 200" preserveAspectRatio="none" className="absolute inset-x-0" style={{ bottom: '40%', height: '20%', width: '100%' }} aria-hidden>
      {SKYLINE.map((b) => (
        <g key={b.x}>
          <rect x={b.x} y={200 - b.h} width={b.w} height={b.h} fill={mix(c.background, '#000000', 80)} />
          <rect x={b.x} y={200 - b.h} width={b.w} height={2} fill={b.sign ? c.accent : c.primary} opacity={0.85} />
          {b.sign && <rect x={b.x + b.w / 2 - 2} y={200 - b.h + 8} width={4} height={Math.min(40, b.h - 12)} fill={c.accent} className="nv-loop" style={{ animation: 'nv-hum 2.6s ease-in-out infinite' }} />}
        </g>
      ))}
    </svg>
  );
}

/** One palm, drawn as a leaning trunk and six fronds; `flip` mirrors it for the other side. */
function Palm({ c, side }: { c: ArtColors; side: 'left' | 'right' }) {
  const fill = mix(c.background, '#000000', 60);
  const fronds = ['M120 40 C 80 20, 40 30, 0 70', 'M120 40 C 90 0, 50 -5, 20 10', 'M120 40 C 130 0, 170 -10, 200 15', 'M120 40 C 160 20, 200 40, 230 80', 'M120 40 C 100 60, 70 90, 55 130', 'M120 40 C 145 60, 170 95, 180 135'];
  return (
    <svg viewBox="0 0 240 600" className="nv-loop absolute bottom-0" aria-hidden
      style={{ [side]: '-1.5%', height: '78%', width: '22%', transform: side === 'right' ? 'scaleX(-1)' : undefined, transformOrigin: 'bottom center' }}>
      <g className="nv-loop" style={{ animation: 'nv-sway 7s ease-in-out infinite', transformOrigin: '60% 100%' }}>
        <path d="M150 600 C 140 420, 125 220, 120 40" stroke={fill} strokeWidth={16} fill="none" strokeLinecap="round" />
        {fronds.map((d) => <path key={d} d={d} stroke={fill} strokeWidth={14} fill="none" strokeLinecap="round" />)}
      </g>
    </svg>
  );
}

/** Full-screen background: sky, striped sun, skyline, palms and a moving grid. `night` drops the sun and lights stars. */
export function NeonSky({ c, night }: { c: ArtColors; night: boolean }) {
  const sky = night
    ? `linear-gradient(180deg, ${mix(c.background, '#000000', 70)} 0%, ${c.background} 45%, ${mix(c.accent, c.background, 25)} 60%)`
    : `linear-gradient(180deg, ${c.background} 0%, ${mix(c.accent, c.background, 35)} 38%, ${mix(sunWarm(c), c.accent, 55)} 60%)`;
  const stripes = 'linear-gradient(180deg, #000 0 52%, transparent 52% 56%, #000 56% 64%, transparent 64% 69%, #000 69% 76%, transparent 76% 82%, #000 82% 88%, transparent 88% 95%, #000 95%)';
  const line = mix(c.accent, '#ffffff', 80);
  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: sky }}>
      {night && Array.from({ length: 24 }, (_, i) => {
        const r = seeded(i + 11);
        return <span key={i} className="nv-loop absolute rounded-full" style={{ left: `${r() * 100}%`, top: `${r() * 45}%`, width: '0.25cqw', height: '0.25cqw', background: c.text, animation: `nv-twinkle ${3 + r() * 4}s ease-in-out ${r() * 3}s infinite` }} />;
      })}
      {!night && (
        <div className="nv-loop absolute left-1/2 rounded-full" style={{ bottom: '40%', width: '30cqw', height: '30cqw', marginLeft: '-15cqw', transform: 'translateY(40%)', background: `linear-gradient(180deg, ${sunWarm(c)} 0%, ${c.accent} 100%)`, WebkitMaskImage: stripes, maskImage: stripes, boxShadow: `0 0 6cqw ${mix(c.accent, 'transparent', 60)}`, animation: 'nv-breathe 9s ease-in-out infinite' }} />
      )}
      <Skyline c={c} />
      <div className="absolute inset-x-0 bottom-0 overflow-hidden" style={{ height: '40%', background: mix(c.background, '#000000', 75), perspective: '30cqw' }}>
        <div className="absolute inset-x-[-50%] top-0" style={{ height: '200%', transform: 'rotateX(62deg)', transformOrigin: 'top center' }}>
          <div className="nv-loop absolute inset-x-0" style={{ top: '-100%', height: '200%', animation: 'nv-grid 2.4s linear infinite',
            backgroundImage: `linear-gradient(90deg, ${line} 0.12cqw, transparent 0.12cqw), linear-gradient(180deg, ${c.accent} 0.15cqw, transparent 0.15cqw)`, backgroundSize: '6cqw 6cqw', opacity: 0.75 }} />
        </div>
        <div className="absolute inset-x-0 top-0" style={{ height: '0.25cqw', background: c.primary, boxShadow: `0 0 1.5cqw ${c.primary}` }} />
      </div>
      <Palm c={c} side="left" />
      <Palm c={c} side="right" />
      <div className="pointer-events-none absolute inset-0" style={{ background: 'repeating-linear-gradient(180deg, rgba(0,0,0,0.16) 0 0.12cqw, transparent 0.12cqw 0.36cqw)' }} />
      <div className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,0.55) 100%)' }} />
    </div>
  );
}

const glow = (color: string, k = 1) => `0 0 ${0.25 * k}cqw ${color}, 0 0 ${0.9 * k}cqw ${color}, 0 0 ${2.4 * k}cqw ${color}`;

/** A lit tube around a webcam (or any box). Strikes on once, then hums. */
export function NeonFrame({ c }: { c: ArtColors }) {
  const tube: CSSProperties = { border: `0.3cqw solid ${mix(c.accent, '#ffffff', 70)}`, boxShadow: `${glow(c.accent)}, inset ${glow(c.accent, 0.6)}`, borderRadius: '1.2cqw' };
  return (
    <div className="nv-loop absolute inset-0" style={{ animation: 'nv-strike 1.4s linear both, nv-hum 3s ease-in-out 1.4s infinite' }}>
      <div className="absolute inset-0" style={tube} />
      <div className="absolute" style={{ inset: '0.7cqw', border: `0.12cqw solid ${c.primary}`, borderRadius: '0.7cqw', opacity: 0.7 }} />
    </div>
  );
}

/** Big sign lettering: a white-hot core with the accent's glow, a second line in the primary colour. */
export function NeonSign({ c, p }: { c: ArtColors; p: Layer['props'] }) {
  const size = Number(p.size) || 6;
  return (
    <div className="nv-loop flex h-full w-full flex-col items-center justify-center text-center" style={{ animation: 'nv-strike 1.6s linear both' }}>
      <span style={{ fontFamily: c.heading, fontSize: `${size}cqw`, lineHeight: 0.95, letterSpacing: '0.04em', textTransform: 'uppercase', color: mix(c.text, c.accent, 80), textShadow: glow(c.accent, 1.3) }}>{String(p.title || p.text || 'Starting soon')}</span>
      {/* A dark glass strip behind the second line, so it reads over the striped sun in every palette. */}
      {p.subtitle && <span className="mt-[1cqw] rounded-[0.4cqw] px-[1.2cqw] py-[0.3cqw]" style={{ fontSize: `${Math.max(1.3, size * 0.3)}cqw`, fontWeight: 600, letterSpacing: '0.3em', textTransform: 'uppercase', color: mix(c.primary, '#ffffff', 75), background: mix(c.background, 'transparent', 78), textShadow: glow(c.primary, 0.45) }}>{String(p.subtitle)}</span>}
    </div>
  );
}

/** A slim glass strip with a lit edge: a handle, a schedule or a "live" line. */
export function NeonBar({ c, p }: { c: ArtColors; p: Layer['props'] }) {
  return (
    <div className="flex h-full w-full items-center overflow-hidden" style={{ background: mix(c.background, 'transparent', 78), borderRadius: '0.6cqw', boxShadow: `inset 0.3cqw 0 0 ${c.primary}`, backdropFilter: 'blur(0.4cqw)' }}>
      {p.title && <span className="nv-loop mx-[0.8cqw] rounded-[0.3cqw] px-[0.6cqw]" style={{ fontSize: `${Number(p.size) * 0.8}cqw`, fontWeight: 800, letterSpacing: '0.12em', color: c.background, background: c.accent, boxShadow: glow(c.accent, 0.5), animation: 'nv-hum 2.2s ease-in-out infinite' }}>{String(p.title)}</span>}
      <span className="truncate px-[0.6cqw]" style={{ fontSize: `${Number(p.size)}cqw`, fontWeight: 600, letterSpacing: '0.06em', color: c.text }}>{String(p.text || '@yourchannel')}</span>
    </div>
  );
}

/** The lower third in the Neon Vice style: a leaning glass card with a tube down its edge. */
export function NeonLowerThird({ c, p }: { c: ArtColors; p: Layer['props'] }) {
  const size = Number(p.size) || 2.6;
  return (
    <div className="flex h-full w-full items-stretch" style={{ transform: 'skewX(-8deg)', transformOrigin: 'bottom left' }}>
      <span style={{ width: '0.45cqw', background: mix(c.accent, '#ffffff', 75), boxShadow: glow(c.accent), borderRadius: '0.3cqw' }} />
      <div className="flex min-w-0 flex-1 flex-col justify-center" style={{ marginLeft: '0.6cqw', padding: '0.5cqw 1.4cqw', background: mix(c.background, 'transparent', 85), borderRadius: '0.4cqw', boxShadow: `inset 0 -0.2cqw 0 ${c.primary}` }}>
        <span className="truncate" style={{ transform: 'skewX(8deg)', fontFamily: c.heading, fontSize: `${size * 1.15}cqw`, lineHeight: 1.05, letterSpacing: '0.04em', textTransform: 'uppercase', color: c.text, textShadow: glow(c.accent, 0.5) }}>{String(p.title || 'Name')}</span>
        {p.subtitle && <span className="truncate" style={{ transform: 'skewX(8deg)', fontSize: `${Math.max(1.2, size * 0.6)}cqw`, letterSpacing: '0.08em', color: c.primary }}>{String(p.subtitle)}</span>}
      </div>
    </div>
  );
}

/** A fired moment as a sign that strikes on, with a split cyan and magenta shadow. */
export function NeonMoment({ c, p }: { c: ArtColors; p: Layer['props'] }) {
  return (
    <div className="grid h-full w-full place-items-center">
      <span className="max-w-full text-center" style={{ fontFamily: c.heading, fontSize: `${Number(p.size)}cqw`, lineHeight: 1, letterSpacing: '0.03em', textTransform: 'uppercase', color: mix(c.text, c.accent, 85),
        textShadow: `-0.35cqw 0 0 ${c.primary}, 0.35cqw 0 0 ${c.accent}, ${glow(c.accent, 1.2)}` }}>{String(p.text)}</span>
    </div>
  );
}
