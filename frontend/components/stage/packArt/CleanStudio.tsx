'use client';

import { crossKeyframes, mix, sizeOf, word, type ArtColors, type ArtProps, type PackArtSet } from './kit';

/**
 * "Clean Studio", Cue's editorial show pack for podcasts and webinars
 * (docs/THEME_PACKS.md): a quiet backdrop, generous space, one accent rule
 * and type that does the work. Pattern: magazine covers and well-made
 * video podcasts (title flush left on a baseline, a small eyebrow above,
 * a thin rule), where nothing moves except to arrive. Motion is slow and
 * small; nothing loops faster than 20 s.
 */

const KEYFRAMES = [
  '@keyframes cs-float{0%,100%{transform:translate(0,0)}50%{transform:translate(2cqw,-1.5cqw)}}',
  '@keyframes cs-rule{from{transform:scaleX(0)}to{transform:scaleX(1)}}',
  '@keyframes cs-up{from{opacity:0;transform:translateY(0.8cqw)}to{opacity:1;transform:none}}',
  '@media (prefers-reduced-motion: reduce){.cs-loop{animation:none!important}}',
].join('');

/** A plain backdrop: two large soft shapes drift, a hairline grid, the accent as one thin rule. Night is a dimmer room. */
function Sky({ c, night }: { c: ArtColors; night: boolean }) {
  const base = night ? mix(c.background, c.text, 90) : c.background;
  const hair = mix(c.text, 'transparent', 5);
  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: base }}>
      <div className="absolute inset-0" style={{ backgroundImage: `linear-gradient(90deg, ${hair} 0.06cqw, transparent 0.06cqw), linear-gradient(180deg, ${hair} 0.06cqw, transparent 0.06cqw)`, backgroundSize: '8.333cqw 8.333cqw' }} />
      <div className="cs-loop absolute rounded-full" style={{ right: '-12cqw', top: '-14cqw', width: '46cqw', height: '46cqw', background: `radial-gradient(circle, ${mix(c.accent, base, 22)} 0%, transparent 68%)`, animation: 'cs-float 26s ease-in-out infinite' }} />
      <div className="cs-loop absolute rounded-full" style={{ left: '-16cqw', bottom: '-20cqw', width: '50cqw', height: '50cqw', background: `radial-gradient(circle, ${mix(c.accent, base, 10)} 0%, transparent 68%)`, animation: 'cs-float 32s ease-in-out -9s infinite reverse' }} />
      <div className="absolute" style={{ left: '6%', right: '6%', bottom: '8%', height: '0.12cqw', background: mix(c.text, 'transparent', 18) }} />
      <div className="absolute" style={{ left: '6%', width: '6cqw', bottom: '8%', height: '0.25cqw', background: c.accent }} />
    </div>
  );
}

/** A hairline around the camera with an accent tick at the corner. */
function Frame({ c }: { c: ArtColors }) {
  return (
    <div className="absolute inset-0" style={{ borderRadius: '0.8cqw', boxShadow: `0 0 0 0.12cqw ${mix(c.text, 'transparent', 30)}, 0 1.2cqw 3cqw ${mix('#000000', 'transparent', 18)}` }}>
      <span className="absolute" style={{ left: '1cqw', bottom: '-0.7cqw', width: '3cqw', height: '0.25cqw', background: c.accent }} />
    </div>
  );
}

/** Editorial title: an eyebrow (the second line) over a big flush-left title and a rule. */
function Sign({ c, p }: ArtProps) {
  const size = sizeOf(p, 6.5);
  return (
    <div className="flex h-full w-full flex-col justify-center" style={{ paddingLeft: '2cqw' }}>
      {p.subtitle && <span className="flex items-center gap-[0.8cqw]" style={{ fontFamily: c.body, fontSize: `${Math.max(1.3, size * 0.22)}cqw`, fontWeight: 600, letterSpacing: '0.16em', textTransform: 'uppercase', color: mix(c.text, c.background, 65), animation: 'cs-up 700ms ease-out both' }}><span style={{ width: '2cqw', height: '0.2cqw', background: c.accent }} />{String(p.subtitle)}</span>}
      <span className="mt-[0.6cqw]" style={{ fontFamily: c.heading, fontSize: `${size}cqw`, lineHeight: 1.02, fontWeight: 600, letterSpacing: '-0.02em', color: c.text, animation: 'cs-up 700ms ease-out 120ms both' }}>{word(p.title || p.text, 'Starting soon')}</span>
      <span className="mt-[1.4cqw] block" style={{ width: '24cqw', height: '0.18cqw', background: c.text, transformOrigin: 'left center', animation: 'cs-rule 900ms cubic-bezier(.6,0,.2,1) 300ms both' }} />
    </div>
  );
}

/** A white card: an accent dot, the short word in small caps, the rest in plain type. */
function Bar({ c, p }: ArtProps) {
  const size = sizeOf(p, 1.6);
  return (
    <div className="flex h-full w-full items-center gap-[0.8cqw] overflow-hidden px-[1cqw]" style={{ background: c.surface, borderRadius: '10cqw', boxShadow: `0 0 0 0.1cqw ${mix(c.text, 'transparent', 12)}` }}>
      <span className="shrink-0 rounded-full" style={{ width: `${size * 0.5}cqw`, height: `${size * 0.5}cqw`, background: c.accent }} />
      {p.title && <span style={{ fontFamily: c.body, fontSize: `${size * 0.8}cqw`, fontWeight: 700, letterSpacing: '0.14em', textTransform: 'uppercase', color: mix(c.text, c.surface, 60) }}>{String(p.title)}</span>}
      <span className="truncate" style={{ fontFamily: c.body, fontSize: `${size}cqw`, fontWeight: 600, color: c.text }}>{word(p.text, '@yourchannel')}</span>
    </div>
  );
}

/** A card with an accent rule on the left: name in the heading face, role in grey. */
function LowerThird({ c, p }: ArtProps) {
  const size = sizeOf(p, 2.6);
  return (
    <div className="flex h-full w-full items-stretch overflow-hidden" style={{ background: c.surface, borderRadius: '0.6cqw', boxShadow: `0 0.6cqw 2cqw ${mix('#000000', 'transparent', 16)}`, animation: 'cs-up 500ms ease-out both' }}>
      <span style={{ width: '0.35cqw', background: c.accent }} />
      <div className="flex min-w-0 flex-1 flex-col justify-center px-[1.4cqw]">
        <span className="truncate" style={{ fontFamily: c.heading, fontSize: `${size * 1.05}cqw`, fontWeight: 600, lineHeight: 1.1, letterSpacing: '-0.01em', color: c.text }}>{word(p.title, 'Name')}</span>
        {p.subtitle && <span className="truncate" style={{ fontFamily: c.body, fontSize: `${Math.max(1.2, size * 0.52)}cqw`, color: mix(c.text, c.surface, 62) }}>{String(p.subtitle)}</span>}
      </div>
    </div>
  );
}

/** A pull quote: the word large in the heading face, underlined by the accent. */
function Moment({ c, p }: ArtProps) {
  return (
    <div className="grid h-full w-full place-items-center">
      <span className="max-w-full px-[2cqw] py-[0.8cqw] text-center" style={{ fontFamily: c.heading, fontSize: `${sizeOf(p, 4)}cqw`, fontWeight: 600, lineHeight: 1.05, letterSpacing: '-0.02em', color: c.text, background: mix(c.surface, 'transparent', 94), borderRadius: '0.6cqw', boxShadow: `inset 0 -0.4cqw 0 ${c.accent}`, animation: 'cs-up 400ms ease-out both' }}>{word(p.text)}</span>
    </div>
  );
}

/**
 * The stinger: a surface panel rises from the bottom, an accent band follows,
 * a hairline draws across the middle, then both continue up and out. The
 * panel covers the canvas from 36% to 64% of the length.
 */
function Stinger({ c, ms }: { c: ArtColors; ms: number }) {
  const css = crossKeyframes('cs-st-0', 36, 64, 'translate(0,105%)', 'translate(0,-105%)') + crossKeyframes('cs-st-1', 30, 70, 'translate(0,105%)', 'translate(0,-105%)')
    + '@keyframes cs-st-line{0%,38%{transform:scaleX(0);opacity:1}54%{transform:scaleX(1);opacity:1}62%,100%{transform:scaleX(1);opacity:0}}';
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-hidden>
      <style>{css}</style>
      <div className="absolute inset-x-0" style={{ top: '-5%', height: '110%', background: c.accent, animation: `cs-st-1 ${ms}ms cubic-bezier(.75,0,.25,1) both` }} />
      <div className="absolute inset-x-0" style={{ top: '-5%', height: '110%', background: c.background, animation: `cs-st-0 ${ms}ms cubic-bezier(.75,0,.25,1) both` }} />
      <div className="absolute left-[10%] right-[10%] top-1/2" style={{ height: '0.2cqw', background: c.text, transformOrigin: 'left center', animation: `cs-st-line ${ms}ms ease-in-out both` }} />
    </div>
  );
}

export const CLEAN_STUDIO_ART: PackArtSet = { keyframes: KEYFRAMES, Sky, Frame, Sign, Bar, LowerThird, Moment, Stinger };
