'use client';

import type { CSSProperties } from 'react';
import { Vignette, crossKeyframes, mix, sizeOf, word, type ArtColors, type ArtProps, type PackArtSet } from './kit';

/**
 * "Signal", Cue's tech and news broadcast pack (docs/THEME_PACKS.md): a
 * deep-blue set with a slowly turning wire globe, a dot-matrix map feel and
 * scanning light; titles sit on solid slabs, lower thirds are two-tier news
 * straps and the moment is a breaking banner. Pattern: TV news graphics
 * packages (a strap with a coloured tag, a persistent ticker at the bottom),
 * built for reading at a glance. No channel names, logos or real networks.
 */

const KEYFRAMES = [
  '@keyframes sg-turn{from{transform:rotateY(0)}to{transform:rotateY(180deg)}}',
  '@keyframes sg-scan{from{transform:translateX(-30%)}to{transform:translateX(130%)}}',
  '@keyframes sg-blink{0%,100%{opacity:1}50%{opacity:.35}}',
  '@keyframes sg-wipe{from{transform:scaleX(0)}to{transform:scaleX(1)}}',
  '@keyframes sg-in{from{opacity:0;transform:translateX(-1.5cqw)}to{opacity:1;transform:none}}',
  '@keyframes sg-shine{0%,60%{transform:translateX(-120%)}100%{transform:translateX(320%)}}',
  '@media (prefers-reduced-motion: reduce){.sg-loop{animation:none!important}}',
].join('');

/** A wire globe: fixed latitude rings and meridians that turn (each a rotating ellipse, transform only). */
function Globe({ c, size }: { c: ArtColors; size: string }) {
  const line = mix(c.primary, 'transparent', 45);
  return (
    <div className="absolute" style={{ width: size, height: size, right: '6%', top: '50%', transform: 'translateY(-50%)', perspective: '60cqw' }}>
      <span className="absolute inset-0 rounded-full" style={{ border: `0.15cqw solid ${line}`, background: `radial-gradient(circle at 35% 35%, ${mix(c.primary, 'transparent', 14)}, transparent 70%)` }} />
      {[20, 40, 60, 80].map((t) => <span key={t} className="absolute left-1/2 -translate-x-1/2 rounded-[50%]" style={{ top: `${t - 1}%`, width: `${Math.sqrt(1 - ((t - 50) / 50) ** 2) * 100}%`, height: '2%', border: `0.1cqw solid ${line}` }} />)}
      {[0, 30, 60, 90, 120, 150].map((d) => (
        <span key={d} className="sg-loop absolute inset-0 rounded-full" style={{ border: `0.12cqw solid ${line}`, transform: `rotateY(${d}deg)`, animation: `sg-turn 40s linear ${-d / 4.5}s infinite` }} />
      ))}
    </div>
  );
}

/** The set: deep gradient, dot matrix, the globe, a scanning light and a base line in the accent. Night drops the light. */
function Sky({ c, night }: { c: ArtColors; night: boolean }) {
  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: `linear-gradient(160deg, ${mix(c.surface, c.background, 70)} 0%, ${c.background} 60%)` }}>
      <div className="absolute inset-0" style={{ backgroundImage: `radial-gradient(circle, ${mix(c.primary, 'transparent', night ? 12 : 22)} 0.1cqw, transparent 0.13cqw)`, backgroundSize: '1.2cqw 1.2cqw', WebkitMaskImage: 'linear-gradient(90deg, transparent 20%, #000 75%)', maskImage: 'linear-gradient(90deg, transparent 20%, #000 75%)' }} />
      <Globe c={c} size="38cqw" />
      {!night && <div className="sg-loop absolute inset-y-0" style={{ width: '18%', background: `linear-gradient(90deg, transparent, ${mix(c.primary, 'transparent', 10)}, transparent)`, animation: 'sg-scan 9s linear infinite' }} />}
      {[18, 34, 66, 82].map((y) => <span key={y} className="absolute inset-x-0" style={{ top: `${y}%`, height: '0.06cqw', background: mix(c.primary, 'transparent', 10) }} />)}
      <div className="absolute inset-x-0 bottom-0" style={{ height: '0.4cqw', background: c.accent }} />
      <Vignette strength={0.4} />
    </div>
  );
}

/** Corner brackets around the camera with an accent tab under it. */
function Frame({ c }: { c: ArtColors }) {
  const arm = (pos: CSSProperties) => <span className="absolute" style={{ width: '2.2cqw', height: '2.2cqw', ...pos }} />;
  const b = `0.3cqw solid ${c.primary}`;
  return (
    <div className="absolute inset-0" style={{ boxShadow: `inset 0 0 0 0.1cqw ${mix(c.primary, 'transparent', 35)}` }}>
      {arm({ left: 0, top: 0, borderLeft: b, borderTop: b })}
      {arm({ right: 0, top: 0, borderRight: b, borderTop: b })}
      {arm({ left: 0, bottom: 0, borderLeft: b, borderBottom: b })}
      {arm({ right: 0, bottom: 0, borderRight: b, borderBottom: b })}
      <span className="absolute" style={{ left: '8%', bottom: 0, width: '20%', height: '0.4cqw', background: c.accent }} />
    </div>
  );
}

/** A title on a solid slab with an accent bar, the second line on a strip below. */
function Sign({ c, p }: ArtProps) {
  const size = sizeOf(p, 6.5);
  return (
    <div className="flex h-full w-full flex-col justify-center" style={{ paddingLeft: '2cqw' }}>
      <div className="flex items-stretch self-start" style={{ transformOrigin: 'left center', animation: 'sg-wipe 500ms cubic-bezier(.7,0,.2,1) both' }}>
        <span style={{ width: '0.8cqw', background: c.accent }} />
        <span className="px-[1.6cqw] py-[0.6cqw]" style={{ fontFamily: c.heading, fontSize: `${size}cqw`, lineHeight: 1, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.01em', color: c.text, background: mix(c.surface, 'transparent', 92) }}>{word(p.title || p.text, 'Starting soon')}</span>
      </div>
      {p.subtitle && <span className="ml-[0.8cqw] self-start px-[1.6cqw] py-[0.3cqw]" style={{ fontFamily: c.body, fontSize: `${Math.max(1.3, size * 0.26)}cqw`, fontWeight: 600, letterSpacing: '0.06em', color: c.background, background: c.primary, animation: 'sg-in 500ms ease-out 350ms both' }}>{String(p.subtitle)}</span>}
    </div>
  );
}

/** A strap: a blinking accent tag with the short word, the rest on the surface. */
function Bar({ c, p }: ArtProps) {
  const size = sizeOf(p, 1.6);
  return (
    <div className="flex h-full w-full items-stretch overflow-hidden" style={{ background: mix(c.surface, 'transparent', 92) }}>
      {p.title && <span className="flex items-center gap-[0.5cqw] px-[0.9cqw]" style={{ fontFamily: c.body, fontSize: `${size * 0.85}cqw`, fontWeight: 800, letterSpacing: '0.1em', textTransform: 'uppercase', color: c.text, background: c.accent }}><span className="sg-loop rounded-full" style={{ width: '0.6cqw', height: '0.6cqw', background: c.text, animation: 'sg-blink 1.4s ease-in-out infinite' }} />{String(p.title)}</span>}
      <span className="flex items-center truncate px-[0.9cqw]" style={{ fontFamily: c.body, fontSize: `${size}cqw`, fontWeight: 600, color: c.text }}>{word(p.text, '@yourchannel')}</span>
    </div>
  );
}

/** A two-tier news strap: name on the surface with a primary rule, role on the accent below. */
function LowerThird({ c, p }: ArtProps) {
  const size = sizeOf(p, 2.6);
  return (
    <div className="flex h-full w-full flex-col justify-center" style={{ transformOrigin: 'left center', animation: 'sg-wipe 450ms cubic-bezier(.7,0,.2,1) both' }}>
      <span className="relative self-start overflow-hidden truncate px-[1.4cqw] py-[0.2cqw]" style={{ maxWidth: '100%', fontFamily: c.heading, fontSize: `${size * 1.05}cqw`, fontWeight: 700, lineHeight: 1.15, textTransform: 'uppercase', color: c.text, background: c.surface, boxShadow: `inset 0 0.25cqw 0 ${c.primary}` }}>{word(p.title, 'Name')}</span>
      {p.subtitle && <span className="self-start truncate px-[1.4cqw]" style={{ maxWidth: '100%', fontFamily: c.body, fontSize: `${Math.max(1.2, size * 0.55)}cqw`, fontWeight: 600, color: c.text, background: c.accent }}>{String(p.subtitle)}</span>}
    </div>
  );
}

/** A breaking banner: the word on the accent with a light that sweeps across it. */
function Moment({ c, p }: ArtProps) {
  return (
    <div className="grid h-full w-full place-items-center">
      <span className="relative max-w-full overflow-hidden px-[2.4cqw] py-[0.6cqw] text-center" style={{ fontFamily: c.heading, fontSize: `${sizeOf(p, 4)}cqw`, fontWeight: 800, lineHeight: 1, textTransform: 'uppercase', color: c.text, background: c.accent, boxShadow: `0 0 0 0.3cqw ${c.background}, 0 0 0 0.5cqw ${c.text}`, transformOrigin: 'center', animation: 'sg-wipe 350ms cubic-bezier(.7,0,.2,1) both' }}>
        {word(p.text)}
        <span className="sg-loop absolute inset-y-0 left-0" style={{ width: '30%', background: 'linear-gradient(90deg, transparent, rgba(255,255,255,.35), transparent)', animation: 'sg-shine 2.4s ease-in-out infinite' }} />
      </span>
    </div>
  );
}

/**
 * The stinger: five horizontal bars sweep in from the right one after
 * another (accent, primary, surface, background), a ring locks on in the
 * centre, then the bars carry on to the left. The full stack covers the
 * canvas from 38% to 62% of the length.
 */
function Stinger({ c, ms }: { c: ArtColors; ms: number }) {
  const colors = [c.accent, c.primary, c.surface, c.background, c.surface];
  const css = colors.map((_, i) => crossKeyframes(`sg-st-${i}`, 26 + i * 3, 62 + i * 2, 'translate(110%,0)', 'translate(-110%,0)')).join('')
    + '@keyframes sg-st-ring{0%,40%{opacity:0;transform:scale(1.6)}48%{opacity:1;transform:scale(1)}58%{opacity:1}64%,100%{opacity:0;transform:scale(.8)}}';
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-hidden>
      <style>{css}</style>
      {colors.map((color, i) => (
        <div key={i} className="absolute inset-x-[-2%]" style={{ top: `${i * 20 - 0.5}%`, height: '21%', background: color, animation: `sg-st-${i} ${ms}ms cubic-bezier(.75,0,.25,1) both` }} />
      ))}
      <div className="absolute inset-0 grid place-items-center">
        <span className="rounded-full" style={{ width: '14cqw', height: '14cqw', border: `0.8cqw solid ${c.accent}`, boxShadow: `0 0 0 1.2cqw ${mix(c.primary, 'transparent', 40)}`, animation: `sg-st-ring ${ms}ms linear both` }} />
      </div>
    </div>
  );
}

export const SIGNAL_ART: PackArtSet = { keyframes: KEYFRAMES, Sky, Frame, Sign, Bar, LowerThird, Moment, Stinger };
