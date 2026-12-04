'use client';

import type { ReactNode } from 'react';
import { Ink, OnInk, Vignette, crossKeyframes, mix, seeded, sizeOf, word, type ArtColors, type ArtProps, type PackArtSet } from './kit';

/**
 * "Samurai Dawn", Cue's ink-wash show pack (docs/THEME_PACKS.md): paper,
 * a rising sun, layered ink mountains, wind in tall grass and drifting
 * petals; signs and lower thirds are brush strokes with a red seal. Original
 * and procedural: no game names, characters, crests, script, fonts or music.
 * Paper is the brand background and ink the brand text, so a dark palette
 * turns it into moonlit ink on indigo. Pattern: a title card in a picture
 * book or a museum scroll, words set beside the art.
 */

const KEYFRAMES = [
  '@keyframes sd-rise{0%,100%{transform:translateY(0)}50%{transform:translateY(-2%)}}',
  '@keyframes sd-sway{0%,100%{transform:skewX(-3deg)}50%{transform:skewX(4deg)}}',
  '@keyframes sd-mist{0%,100%{transform:translateX(-3%)}50%{transform:translateX(3%)}}',
  '@keyframes sd-petal{0%{transform:translate(0,0) rotate(0);opacity:0}10%{opacity:1}90%{opacity:1}100%{transform:translate(-38cqw,46cqh) rotate(540deg);opacity:0}}',
  '@keyframes sd-stroke{from{transform:scaleX(0)}to{transform:scaleX(1)}}',
  '@keyframes sd-ink{from{opacity:0;transform:translateY(0.6cqw)}to{opacity:1;transform:none}}',
  '@media (prefers-reduced-motion: reduce){.sd-loop{animation:none!important}}',
].join('');

/** One soft ridge across a 1000x300 box (smooth curves through seeded peaks). */
function ridge(seed: number, base: number, amp: number): string {
  const r = seeded(seed);
  const pts = Array.from({ length: 14 }, (_, i) => [i * (1000 / 13), base - r() * amp - Math.sin(i * 0.9 + seed) * amp * 0.35]);
  let d = `M0 300 L0 ${pts[0][1].toFixed(0)}`;
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    d += ` Q${x0.toFixed(0)} ${y0.toFixed(0)} ${((x0 + x1) / 2).toFixed(0)} ${((y0 + y1) / 2).toFixed(0)}`;
  }
  return `${d} L1000 ${pts[pts.length - 1][1].toFixed(0)} L1000 300 Z`;
}
const RIDGES = [ridge(5, 140, 110), ridge(9, 200, 80), ridge(13, 250, 55)];

/** Tapered, curved grass blades in a 1000x200 box. */
const BLADES = (() => {
  const r = seeded(21);
  return Array.from({ length: 54 }, (_, i) => {
    const x = (i / 54) * 1000 + r() * 14, h = 70 + r() * 120, lean = (r() - 0.35) * 70, w = 3 + r() * 3;
    return `M${(x - w).toFixed(0)} 200 Q${(x + lean * 0.3).toFixed(0)} ${(200 - h * 0.6).toFixed(0)} ${(x + lean).toFixed(0)} ${(200 - h).toFixed(0)} Q${(x + lean * 0.3 + w).toFixed(0)} ${(200 - h * 0.55).toFixed(0)} ${(x + w).toFixed(0)} 200 Z`;
  });
})();

function Grass({ c }: { c: ArtColors }) {
  const groups = [0, 1, 2].map((g) => BLADES.filter((_, i) => i % 3 === g));
  return (
    <svg viewBox="0 0 1000 200" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0" style={{ height: '24%', width: '100%' }} aria-hidden>
      {groups.map((g, i) => (
        <g key={i} className="sd-loop" style={{ animation: `sd-sway ${5 + i * 1.3}s ease-in-out ${i * 0.6}s infinite`, transformOrigin: '50% 100%', transformBox: 'fill-box' }}>
          {g.map((d) => <path key={d} d={d} fill={c.text} opacity={0.7 + i * 0.12} />)}
        </g>
      ))}
    </svg>
  );
}

function Petals({ c }: { c: ArtColors }) {
  const r = seeded(31);
  return (
    <>
      {Array.from({ length: 14 }, (_, i) => (
        <span key={i} className="sd-loop absolute" style={{ left: `${40 + r() * 70}%`, top: `${-5 + r() * 30}%`, width: '0.9cqw', height: '0.5cqw', borderRadius: '50% 0 50% 0', background: mix(c.accent, c.background, 75), animation: `sd-petal ${9 + r() * 7}s linear ${-r() * 12}s infinite` }} />
      ))}
    </>
  );
}

/** Paper, the sun (a pale moon off to the side at night), three ink ridges, mist, grass and petals. */
function Sky({ c, night }: { c: ArtColors; night: boolean }) {
  const paper = night ? mix(c.background, c.text, 90) : c.background;
  const laid = `repeating-linear-gradient(180deg, ${mix(c.text, 'transparent', 3)} 0 0.05cqw, transparent 0.05cqw 0.7cqw)`;
  const glow = `radial-gradient(ellipse at ${night ? '78% 22%' : '50% 35%'}, ${mix(c.accent, paper, night ? 5 : 14)} 0%, ${paper} 60%)`;
  const sun = night
    ? { right: '12%', top: '9%', width: '15cqw', height: '15cqw', background: mix(c.text, paper, 14), boxShadow: `0 0 0 0.25cqw ${mix(c.text, paper, 22)}` }
    : { left: '50%', top: '35%', width: '28cqw', height: '28cqw', marginLeft: '-14cqw', background: c.accent };
  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: `${laid}, ${glow}` }}>
      <div className="sd-loop absolute rounded-full" style={{ ...sun, animation: 'sd-rise 14s ease-in-out infinite' }} />
      <svg viewBox="0 0 1000 300" preserveAspectRatio="none" className="absolute inset-x-0" style={{ bottom: '12%', height: '44%', width: '100%' }} aria-hidden>
        {RIDGES.map((d, i) => <path key={d} d={d} fill={mix(c.text, paper, [18, 34, 55][i])} />)}
      </svg>
      <div className="sd-loop absolute inset-x-[-10%]" style={{ bottom: '18%', height: '14%', background: `linear-gradient(180deg, transparent, ${mix(paper, 'transparent', 55)} 50%, transparent)`, animation: 'sd-mist 18s ease-in-out infinite' }} />
      <div className="absolute inset-x-0 bottom-0" style={{ height: '16%', background: `linear-gradient(180deg, ${mix(c.text, paper, 55)}, ${mix(c.text, paper, 70)})` }} />
      <Grass c={c} />
      {!night && <Petals c={c} />}
      <Vignette strength={night ? 0.35 : 0.15} />
    </div>
  );
}

/** A red seal: a square stamp with a carved border and a plain mark (never a character). */
function Seal({ c, size, children }: { c: ArtColors; size: string; children?: ReactNode }) {
  return (
    <span className="grid shrink-0 place-items-center" style={{ minWidth: size, height: size, padding: '0 0.5cqw', background: c.accent, color: c.background, borderRadius: '0.2cqw', boxShadow: `inset 0 0 0 0.18cqw ${mix(c.background, 'transparent', 55)}` }}>{children}</span>
  );
}

/** Four brush strokes around a camera, with a seal in the corner. */
function Frame({ c }: { c: ArtColors }) {
  const t = '0.9cqw';
  return (
    <div className="absolute inset-0">
      <Ink color={c.text} seed={41} className="absolute" style={{ left: '-1.5%', right: '-3%', top: `calc(-${t} / 2)`, height: t }} />
      <Ink color={c.text} seed={42} className="absolute" style={{ left: '-3%', right: '-1.5%', bottom: `calc(-${t} / 2)`, height: t, transform: 'scaleX(-1)' }} />
      <Ink color={c.text} seed={43} shape="vbrush" className="absolute" style={{ top: '-3%', bottom: '-1.5%', left: `calc(-${t} / 2)`, width: t }} />
      <Ink color={c.text} seed={44} shape="vbrush" className="absolute" style={{ top: '-1.5%', bottom: '-3%', right: `calc(-${t} / 2)`, width: t, transform: 'scaleY(-1)' }} />
      <span className="absolute" style={{ right: '0.8cqw', bottom: '0.8cqw' }}><Seal c={c} size="2cqw"><span style={{ width: '0.8cqw', height: '0.8cqw', borderRadius: '50%', border: `0.2cqw solid ${c.background}` }} /></Seal></span>
    </div>
  );
}

/** Title in ink with a red brush stroke drawn under it, then the second line. */
function Sign({ c, p }: ArtProps) {
  const size = sizeOf(p, 7);
  return (
    <div className="flex h-full w-full flex-col items-center justify-center text-center">
      <span style={{ fontFamily: c.heading, fontSize: `${size}cqw`, lineHeight: 1, fontWeight: 700, color: c.text, animation: 'sd-ink 900ms ease-out both' }}>{word(p.title || p.text, 'Starting soon')}</span>
      <span className="relative mt-[0.6cqw] block" style={{ width: `${Math.min(62, size * 6.5)}cqw`, height: `${size * 0.22}cqw`, transformOrigin: 'left center', animation: 'sd-stroke 700ms cubic-bezier(.6,0,.2,1) 200ms both' }}>
        <Ink color={c.accent} seed={7} />
      </span>
      {p.subtitle && <span className="mt-[1cqw] rounded-[0.2cqw] px-[0.8cqw]" style={{ fontFamily: c.body, fontSize: `${Math.max(1.3, size * 0.26)}cqw`, fontWeight: 600, letterSpacing: '0.3em', textTransform: 'uppercase', color: c.text, background: mix(c.background, 'transparent', 70), animation: 'sd-ink 900ms ease-out 500ms both' }}>{String(p.subtitle)}</span>}
    </div>
  );
}

/** A paper strip with an ink edge: a seal holds the short word, ink the rest. */
function Bar({ c, p }: ArtProps) {
  const size = sizeOf(p, 1.6);
  return (
    <div className="flex h-full w-full items-center gap-[0.8cqw] overflow-hidden" style={{ background: mix(c.background, 'transparent', 90), borderLeft: `0.45cqw solid ${c.text}`, padding: '0 0.8cqw', borderRadius: '0.2cqw' }}>
      {p.title && <Seal c={c} size={`${size * 1.6}cqw`}><span style={{ fontFamily: c.body, fontSize: `${size * 0.8}cqw`, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase' }}>{String(p.title)}</span></Seal>}
      <span className="truncate" style={{ fontFamily: c.heading, fontSize: `${size}cqw`, fontWeight: 700, color: c.text }}>{word(p.text, '@yourchannel')}</span>
    </div>
  );
}

/** A wide ink stroke carrying the name in paper colour; the role sits on paper below. */
function LowerThird({ c, p }: ArtProps) {
  const size = sizeOf(p, 2.6);
  return (
    <div className="flex h-full w-full flex-col justify-center">
      <OnInk color={c.text} seed={9} className="relative flex items-center" style={{ height: '62%', transformOrigin: 'left center', animation: 'sd-stroke 600ms cubic-bezier(.6,0,.2,1) both' }}>
        <span className="relative ml-[1.4cqw]"><Seal c={c} size={`${size * 0.9}cqw`} /></span>
        <span className="relative truncate px-[1cqw]" style={{ fontFamily: c.heading, fontSize: `${size * 1.1}cqw`, fontWeight: 700, lineHeight: 1.05, color: c.background, animation: 'sd-ink 500ms ease-out 250ms both' }}>{word(p.title, 'Name')}</span>
      </OnInk>
      {p.subtitle && <span className="ml-[3cqw] mt-[0.3cqw] self-start truncate rounded-[0.2cqw] px-[0.8cqw]" style={{ fontFamily: c.body, fontSize: `${Math.max(1.2, size * 0.55)}cqw`, fontWeight: 600, letterSpacing: '0.08em', color: c.text, background: mix(c.background, 'transparent', 90) }}>{String(p.subtitle)}</span>}
    </div>
  );
}

/** A red ink splash with the word stamped across it. */
function Moment({ c, p }: ArtProps) {
  return (
    <div className="relative grid h-full w-full place-items-center">
      <Ink color={c.accent} seed={12} shape="splash" className="absolute inset-[4%_8%]" style={{ transform: 'rotate(-4deg)' }} />
      <span className="relative max-w-full text-center" style={{ fontFamily: c.heading, fontSize: `${sizeOf(p, 4)}cqw`, fontWeight: 800, lineHeight: 1, color: c.background, transform: 'rotate(-4deg)' }}>{word(p.text)}</span>
    </div>
  );
}

/**
 * The stinger: an ink stroke sweeps the frame left to right, a red one
 * follows, the sun stamps in the middle, then both strokes carry on out.
 * The ink covers the whole canvas from 34% to 66% of the length.
 */
function Stinger({ c, ms }: { c: ArtColors; ms: number }) {
  const css = crossKeyframes('sd-st-0', 34, 66, 'translate(-140%,0)', 'translate(140%,0)') + crossKeyframes('sd-st-1', 40, 60, 'translate(-140%,0)', 'translate(140%,0)')
    + '@keyframes sd-st-sun{0%,40%{opacity:0;transform:scale(1.8)}47%{opacity:1;transform:scale(1)}58%{opacity:1;transform:scale(1)}64%,100%{opacity:0;transform:scale(.8)}}';
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-hidden>
      <style>{css}</style>
      <div className="absolute" style={{ inset: '-10% -30%', animation: `sd-st-0 ${ms}ms cubic-bezier(.7,0,.3,1) both` }}>
        <span className="absolute inset-y-[18%] inset-x-0" style={{ background: c.text }} />
        <Ink color={c.text} seed={15} className="absolute inset-x-0 top-0" style={{ height: '40%' }} />
        <Ink color={c.text} seed={16} className="absolute inset-x-0 bottom-0" style={{ height: '40%' }} />
      </div>
      <div className="absolute" style={{ inset: '34% -30%', animation: `sd-st-1 ${ms}ms cubic-bezier(.7,0,.3,1) both`, zIndex: 1 }}>
        <Ink color={c.accent} seed={17} />
      </div>
      <div className="absolute inset-0 grid place-items-center" style={{ zIndex: 3 }}>
        <span className="rounded-full" style={{ width: '18cqw', height: '18cqw', background: c.background, boxShadow: `0 0 0 0.8cqw ${c.accent}`, animation: `sd-st-sun ${ms}ms linear both` }} />
      </div>
    </div>
  );
}

export const SAMURAI_DAWN_ART: PackArtSet = { keyframes: KEYFRAMES, Sky, Frame, Sign, Bar, LowerThird, Moment, Stinger };
