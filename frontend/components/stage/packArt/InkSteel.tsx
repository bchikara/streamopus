'use client';

import type { CSSProperties, ReactNode } from 'react';
import { Vignette, crossKeyframes, mix, sizeOf, word, type ArtColors, type ArtProps, type PackArtSet } from './kit';

/**
 * "Ink and Steel", Cue's comic-panel show pack (docs/THEME_PACKS.md):
 * halftone skies, speed lines, riveted steel plates and caption boxes with
 * hard ink outlines; moments burst out of a starburst. Original and
 * procedural: no publisher, hero, logo, lettering font or game. Pattern: a
 * printed comic page, where every word lives in a box (caption, balloon,
 * burst) so it reads over any art.
 */

const INK = '#0B0B0D';
const KEYFRAMES = [
  '@keyframes is-spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}',
  '@keyframes is-drift{from{transform:translate(0,0)}to{transform:translate(1.6cqw,1.6cqw)}}',
  '@keyframes is-slam{0%{opacity:0;transform:scale(1.25) rotate(-3deg)}60%{opacity:1;transform:scale(.97) rotate(-3deg)}100%{opacity:1;transform:scale(1) rotate(-3deg)}}',
  '@keyframes is-pop{0%{transform:scale(0) rotate(-12deg)}70%{transform:scale(1.08) rotate(-6deg)}100%{transform:scale(1) rotate(-6deg)}}',
  '@keyframes is-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.03)}}',
  '@media (prefers-reduced-motion: reduce){.is-loop{animation:none!important}}',
].join('');

const halftone = (color: string, size = 1.6): CSSProperties => ({ backgroundImage: `radial-gradient(circle, ${color} 28%, transparent 30%)`, backgroundSize: `${size}cqw ${size}cqw` });
/** A starburst outline, as a clip-path polygon with `n` points. */
function burst(n: number, inner = 0.62): string {
  return `polygon(${Array.from({ length: n * 2 }, (_, i) => {
    const r = i % 2 ? inner * 50 : 50;
    const a = (Math.PI * i) / n;
    return `${(50 + r * Math.cos(a)).toFixed(1)}% ${(50 + r * Math.sin(a)).toFixed(1)}%`;
  }).join(',')})`;
}
const BURST = burst(14);
/** Halftone only in two opposite corners, so the middle stays calm for words. */
const CORNERS = 'radial-gradient(45% 60% at 0% 0%, #000 0 35%, transparent 100%), radial-gradient(45% 60% at 100% 100%, #000 0 35%, transparent 100%)';

/** A steel plate: brushed metal in the surface colour with a rivet in each corner. */
function Plate({ c, style, children }: { c: ArtColors; style: CSSProperties; children?: ReactNode }) {
  const rivet = `radial-gradient(circle at 35% 35%, ${mix(c.text, c.surface, 55)} 0 35%, ${mix(c.surface, INK, 55)} 60%)`;
  return (
    <div className="absolute" style={{ background: `repeating-linear-gradient(90deg, ${c.surface} 0 0.3cqw, ${mix(c.surface, c.text, 90)} 0.3cqw 0.5cqw)`, border: `0.3cqw solid ${INK}`, ...style }}>
      {[['0.5cqw', '0.5cqw'], ['0.5cqw', 'auto'], ['auto', '0.5cqw'], ['auto', 'auto']].map(([top, left], i) => (
        <span key={i} className="absolute rounded-full" style={{ width: '0.8cqw', height: '0.8cqw', top: top === 'auto' ? undefined : top, bottom: top === 'auto' ? '0.5cqw' : undefined, left: left === 'auto' ? undefined : left, right: left === 'auto' ? '0.5cqw' : undefined, background: rivet }} />
      ))}
      {children}
    </div>
  );
}

/** Speed lines from the centre, halftone in the corners, steel plates top and bottom; night is a quiet, darker page. */
function Sky({ c, night }: { c: ArtColors; night: boolean }) {
  const lines = `repeating-conic-gradient(from 0deg at 50% 50%, ${mix(c.primary, 'transparent', night ? 18 : 40)} 0deg 2deg, transparent 2deg 9deg)`;
  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: `radial-gradient(ellipse at 50% 45%, ${mix(c.accent, c.background, night ? 10 : 30)} 0%, ${c.background} 70%)` }}>
      <div className="is-loop absolute left-1/2 top-1/2" style={{ width: '160cqw', height: '160cqw', marginLeft: '-80cqw', marginTop: '-80cqw', background: lines, animation: 'is-spin 120s linear infinite' }} />
      <div className="is-loop absolute inset-[-4%]" style={{ ...halftone(mix(c.accent, 'transparent', night ? 25 : 55), 1.4), WebkitMaskImage: CORNERS, maskImage: CORNERS, animation: 'is-drift 6s linear infinite alternate' }} />
      <div className="absolute inset-0" style={{ background: `linear-gradient(105deg, transparent 0 63%, ${INK} 63% 64%, transparent 64%)` }} />
      <Plate c={c} style={{ left: '-1%', right: '-1%', top: '-0.5%', height: '9%' }} />
      <Plate c={c} style={{ left: '-1%', right: '-1%', bottom: '-0.5%', height: '11%' }} />
      <Vignette strength={night ? 0.6 : 0.35} />
    </div>
  );
}

/** A comic panel border: thick ink with an accent ring inside, kept within the camera's box. */
function Frame({ c }: { c: ArtColors }) {
  return <div className="absolute inset-0" style={{ border: `0.45cqw solid ${INK}`, boxShadow: `inset 0 0 0 0.3cqw ${c.accent}`, borderRadius: '0.2cqw' }} />;
}

/** The title slammed onto a tilted panel, the second line in a caption box. */
function Sign({ c, p }: ArtProps) {
  const size = sizeOf(p, 8);
  return (
    <div className="flex h-full w-full flex-col items-center justify-center text-center">
      <span className="px-[2cqw] py-[0.4cqw]" style={{ fontFamily: c.heading, fontSize: `${size}cqw`, lineHeight: 1, fontWeight: 700, textTransform: 'uppercase', color: c.text, background: INK, border: `0.35cqw solid ${c.text}`, boxShadow: `0.9cqw 0.9cqw 0 ${c.primary}`, textShadow: `0.3cqw 0.3cqw 0 ${c.primary}`, animation: 'is-slam 500ms cubic-bezier(.2,.8,.2,1) both' }}>{word(p.title || p.text, 'Starting soon')}</span>
      {p.subtitle && <span className="mt-[2cqw] px-[1.2cqw] py-[0.3cqw]" style={{ fontFamily: c.body, fontSize: `${Math.max(1.3, size * 0.24)}cqw`, fontWeight: 800, letterSpacing: '0.12em', textTransform: 'uppercase', color: INK, background: c.accent, border: `0.25cqw solid ${INK}`, transform: 'rotate(1.5deg)' }}>{String(p.subtitle)}</span>}
    </div>
  );
}

/** A caption strip: the short word on yellow, the rest on ink. */
function Bar({ c, p }: ArtProps) {
  const size = sizeOf(p, 1.6);
  return (
    <div className="flex h-full w-full items-stretch overflow-hidden" style={{ border: `0.25cqw solid ${INK}`, boxShadow: `0.4cqw 0.4cqw 0 ${INK}`, background: c.surface }}>
      {p.title && <span className="flex items-center px-[0.8cqw]" style={{ fontFamily: c.body, fontSize: `${size * 0.85}cqw`, fontWeight: 800, letterSpacing: '0.1em', textTransform: 'uppercase', color: INK, background: c.accent, borderRight: `0.25cqw solid ${INK}` }}>{String(p.title)}</span>}
      <span className="flex items-center truncate px-[0.8cqw]" style={{ fontFamily: c.heading, fontSize: `${size}cqw`, fontWeight: 700, letterSpacing: '0.04em', color: c.text }}>{word(p.text, '@yourchannel')}</span>
    </div>
  );
}

/** A caption box for the name, a steel strip for the role, both with hard ink edges. */
function LowerThird({ c, p }: ArtProps) {
  const size = sizeOf(p, 2.6);
  return (
    <div className="flex h-full w-full flex-col justify-center" style={{ transform: 'skewX(-6deg)' }}>
      <span className="self-start truncate px-[1.2cqw]" style={{ maxWidth: '100%', fontFamily: c.heading, fontSize: `${size * 1.15}cqw`, lineHeight: 1.15, fontWeight: 700, textTransform: 'uppercase', color: INK, background: c.accent, border: `0.3cqw solid ${INK}`, boxShadow: `0.5cqw 0.5cqw 0 ${INK}` }}>{word(p.title, 'Name')}</span>
      {p.subtitle && <span className="ml-[1.5cqw] mt-[0.4cqw] self-start truncate px-[1cqw]" style={{ maxWidth: '95%', fontFamily: c.body, fontSize: `${Math.max(1.2, size * 0.55)}cqw`, fontWeight: 700, letterSpacing: '0.08em', color: c.text, background: c.surface, border: `0.25cqw solid ${INK}` }}>{String(p.subtitle)}</span>}
    </div>
  );
}

/** A starburst that pops in, with the word in heavy ink. */
function Moment({ c, p }: ArtProps) {
  return (
    <div className="relative grid h-full w-full place-items-center">
      <span className="absolute inset-[3%_5%]" style={{ background: INK, clipPath: BURST, animation: 'is-pop 450ms cubic-bezier(.2,.8,.2,1) both' }} />
      <span className="absolute inset-[9%_9%]" style={{ background: c.accent, clipPath: BURST, animation: 'is-pop 450ms cubic-bezier(.2,.8,.2,1) both' }}>
        <span className="absolute inset-0" style={halftone(mix(c.primary, 'transparent', 45), 1.1)} />
      </span>
      <span className="relative max-w-[70%] text-center" style={{ fontFamily: c.heading, fontSize: `${sizeOf(p, 4)}cqw`, fontWeight: 700, lineHeight: 1, textTransform: 'uppercase', color: INK, transform: 'rotate(-6deg)', textShadow: `0.2cqw 0.2cqw 0 ${c.text}` }}>{word(p.text)}</span>
    </div>
  );
}

/**
 * The stinger: three tilted panels slam in from three sides (yellow
 * halftone, steel, red), a starburst flashes on the cut, then the panels
 * leave the way they came. The first panel covers the canvas from 32% to 68%.
 */
function Stinger({ c, ms }: { c: ArtColors; ms: number }) {
  const panels: Array<{ from: string; bg: string; inset: string; inAt: number; outAt: number }> = [
    { from: 'translate(-130%,0)', bg: c.background, inset: '-15% -20%', inAt: 32, outAt: 68 },
    { from: 'translate(0,-130%)', bg: c.surface, inset: '-30% 30% 45% -10%', inAt: 38, outAt: 62 },
    { from: 'translate(130%,0)', bg: c.primary, inset: '45% -10% -30% 35%', inAt: 42, outAt: 60 },
  ];
  const css = panels.map((pn, i) => crossKeyframes(`is-st-${i}`, pn.inAt, pn.outAt, pn.from, pn.from, 'rotate(-4deg)')).join('')
    + '@keyframes is-st-burst{0%,42%{opacity:0;transform:scale(.2) rotate(-20deg)}48%{opacity:1;transform:scale(1.1) rotate(-6deg)}58%{opacity:1;transform:scale(1) rotate(-6deg)}64%,100%{opacity:0;transform:scale(.6) rotate(10deg)}}';
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-hidden>
      <style>{css}</style>
      {panels.map((pn, i) => (
        <div key={i} className="absolute" style={{ inset: pn.inset, background: pn.bg, border: `0.6cqw solid ${INK}`, animation: `is-st-${i} ${ms}ms cubic-bezier(.7,0,.3,1) both`, zIndex: i }}>
          {i === 0 && <span className="absolute inset-0" style={halftone(mix(c.accent, 'transparent', 60), 1.4)} />}
        </div>
      ))}
      <div className="absolute inset-0 grid place-items-center" style={{ zIndex: 4 }}>
        <span style={{ width: '26cqw', height: '26cqw', background: c.accent, clipPath: BURST, animation: `is-st-burst ${ms}ms linear both` }} />
      </div>
    </div>
  );
}

export const INK_STEEL_ART: PackArtSet = { keyframes: KEYFRAMES, Sky, Frame, Sign, Bar, LowerThird, Moment, Stinger };
