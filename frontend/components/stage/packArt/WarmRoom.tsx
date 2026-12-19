'use client';

import { Vignette, crossKeyframes, mix, seeded, sizeOf, word, type ArtColors, type ArtProps, type PackArtSet } from './kit';

/**
 * "Warm Room", Cue's cosy talk-show pack (docs/THEME_PACKS.md): wood
 * panelling, a lamp's pool of light, a shelf with books and a plant, soft
 * out-of-focus lights; cards look like stitched leather and the moment is a
 * speech bubble. Pattern: late-night talk sets and living-room podcasts,
 * warm and still, with light that breathes rather than moves.
 */

const KEYFRAMES = [
  '@keyframes wr-glow{0%,100%{opacity:.85;transform:scale(1)}50%{opacity:1;transform:scale(1.04)}}',
  '@keyframes wr-bokeh{0%,100%{opacity:.15}50%{opacity:.55}}',
  '@keyframes wr-in{from{opacity:0;transform:translateY(0.8cqw)}to{opacity:1;transform:none}}',
  '@keyframes wr-leaf{0%,100%{transform:rotate(-2deg)}50%{transform:rotate(2deg)}}',
  '@media (prefers-reduced-motion: reduce){.wr-loop{animation:none!important}}',
].join('');

const BOOKS = (() => {
  const r = seeded(41);
  const out: Array<{ x: number; w: number; h: number; tone: number }> = [];
  for (let x = 0; x < 300;) { const w = 8 + Math.round(r() * 10); out.push({ x, w, h: 40 + Math.round(r() * 30), tone: Math.floor(r() * 3) }); x += w + 1 + (r() > 0.85 ? 14 : 0); }
  return out;
})();
const BOKEH = (() => { const r = seeded(43); return Array.from({ length: 16 }, () => ({ x: r() * 100, y: 8 + r() * 50, s: 2 + r() * 4, d: 4 + r() * 5, o: -r() * 6 })); })();

/** One shelf with books and a potted plant, drawn in the room's own tones. */
function Shelf({ c, dim }: { c: ArtColors; dim: number }) {
  const tones = [mix(c.accent, c.surface, 45), mix(c.primary, c.surface, 50), mix(c.text, c.surface, 30)];
  return (
    <svg viewBox="0 0 420 110" className="absolute" style={{ right: '5%', top: '22%', width: '32%', opacity: dim }} aria-hidden>
      {BOOKS.map((b) => <rect key={b.x} x={b.x} y={90 - b.h} width={b.w} height={b.h} rx={1.5} fill={tones[b.tone]} />)}
      <rect x={0} y={90} width={420} height={8} fill={mix(c.surface, '#000000', 70)} />
      <g className="wr-loop" style={{ animation: 'wr-leaf 9s ease-in-out infinite', transformOrigin: '370px 90px' }}>
        {[[-30, 30], [-10, 40], [12, 36], [30, 26], [-22, 18]].map(([dx, h]) => <ellipse key={dx} cx={370 + dx * 0.7} cy={62 - h * 0.4} rx={8} ry={h * 0.6} transform={`rotate(${dx} ${370 + dx * 0.7} ${62 - h * 0.4})`} fill={mix(c.primary, '#3B5B3A', 35)} />)}
      </g>
      <path d="M352 62 L388 62 L382 90 L358 90 Z" fill={mix(c.accent, c.surface, 30)} />
    </svg>
  );
}

/** Wood panelling, the lamp's pool of light, a shelf and soft lights; night dims the lamp. */
function Sky({ c, night }: { c: ArtColors; night: boolean }) {
  const plank = `repeating-linear-gradient(90deg, ${c.background} 0 5.6cqw, ${mix(c.background, '#000000', 80)} 5.6cqw 5.75cqw, ${mix(c.background, c.surface, 70)} 5.75cqw 11.5cqw, ${mix(c.background, '#000000', 80)} 11.5cqw 11.65cqw)`;
  const grain = `repeating-linear-gradient(92deg, transparent 0 0.5cqw, ${mix(c.text, 'transparent', 3)} 0.5cqw 0.6cqw)`;
  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: `${grain}, ${plank}` }}>
      <div className="wr-loop absolute rounded-full" style={{ left: '-14cqw', top: '-26cqw', width: '70cqw', height: '70cqw', background: `radial-gradient(circle, ${mix(c.accent, 'transparent', night ? 30 : 55)} 0%, transparent 65%)`, animation: 'wr-glow 7s ease-in-out infinite' }} />
      <Shelf c={c} dim={night ? 0.55 : 0.9} />
      {BOKEH.map((b, i) => <span key={i} className="wr-loop absolute rounded-full" style={{ left: `${b.x}%`, top: `${b.y}%`, width: `${b.s}cqw`, height: `${b.s}cqw`, background: mix(c.accent, 'transparent', 60), filter: 'blur(0.4cqw)', animation: `wr-bokeh ${b.d}s ease-in-out ${b.o}s infinite` }} />)}
      <div className="absolute inset-x-0 bottom-0" style={{ height: '16%', background: `linear-gradient(180deg, ${mix(c.surface, '#000000', 80)} 0 0.4cqw, ${mix(c.surface, '#000000', 60)} 0.4cqw)` }} />
      <div className="absolute inset-0" style={{ background: `linear-gradient(180deg, transparent 50%, ${mix('#000000', 'transparent', night ? 55 : 30)})` }} />
      <Vignette strength={night ? 0.7 : 0.5} />
    </div>
  );
}

/** A wooden picture frame with a lamp-lit mat line. */
function Frame({ c }: { c: ArtColors }) {
  return (
    <div className="absolute inset-0" style={{ borderRadius: '1cqw', border: `0.7cqw solid ${mix(c.surface, '#000000', 85)}`, boxShadow: `inset 0 0 0 0.2cqw ${mix(c.accent, 'transparent', 70)}, 0 0 3cqw ${mix(c.accent, 'transparent', 25)}, 0 0.8cqw 2cqw rgba(0,0,0,.45)` }} />
  );
}

/** A warm title with a hand-drawn underline and an italic second line. */
function Sign({ c, p }: ArtProps) {
  const size = sizeOf(p, 7);
  return (
    <div className="flex h-full w-full flex-col items-center justify-center text-center">
      <span style={{ fontFamily: c.heading, fontSize: `${size}cqw`, lineHeight: 1.02, fontWeight: 700, color: c.text, textShadow: `0 0 2.5cqw ${mix(c.accent, 'transparent', 45)}`, animation: 'wr-in 900ms ease-out both' }}>{word(p.title || p.text, 'Starting soon')}</span>
      <svg viewBox="0 0 300 20" className="mt-[0.4cqw]" style={{ width: `${Math.min(46, size * 4.6)}cqw`, animation: 'wr-in 900ms ease-out 250ms both' }} aria-hidden>
        <path d="M4 12 C 60 2, 120 18, 170 9 S 260 4, 296 11" stroke={c.accent} strokeWidth={4} fill="none" strokeLinecap="round" />
      </svg>
      {p.subtitle && <span className="mt-[0.6cqw]" style={{ fontFamily: c.heading, fontStyle: 'italic', fontSize: `${Math.max(1.3, size * 0.32)}cqw`, fontWeight: 600, color: mix(c.primary, c.text, 45), textShadow: '0 0.15cqw 0.8cqw rgba(0,0,0,.65)', animation: 'wr-in 900ms ease-out 450ms both' }}>{String(p.subtitle)}</span>}
    </div>
  );
}

const stitch = (c: ArtColors) => `0.12cqw dashed ${mix(c.accent, 'transparent', 70)}`;

/** A leather strip with stitching: the short word in lamp colour. */
function Bar({ c, p }: ArtProps) {
  const size = sizeOf(p, 1.6);
  return (
    <div className="relative flex h-full w-full items-center gap-[0.8cqw] overflow-hidden px-[1.2cqw]" style={{ background: c.surface, borderRadius: '1.2cqw', boxShadow: '0 0.4cqw 1.2cqw rgba(0,0,0,.4)' }}>
      <span className="pointer-events-none absolute inset-[0.35cqw]" style={{ border: stitch(c), borderRadius: '0.9cqw' }} />
      {p.title && <span style={{ fontFamily: c.body, fontSize: `${size * 0.82}cqw`, fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', color: c.accent }}>{String(p.title)}</span>}
      <span className="truncate" style={{ fontFamily: c.body, fontSize: `${size}cqw`, fontWeight: 600, color: c.text }}>{word(p.text, '@yourchannel')}</span>
    </div>
  );
}

/** A stitched card with a lamp dot: name in the heading face, role in the second colour. */
function LowerThird({ c, p }: ArtProps) {
  const size = sizeOf(p, 2.6);
  return (
    <div className="relative flex h-full w-full items-center gap-[1cqw] overflow-hidden px-[1.4cqw]" style={{ background: mix(c.surface, 'transparent', 95), borderRadius: '1.2cqw', boxShadow: '0 0.6cqw 2cqw rgba(0,0,0,.45)', animation: 'wr-in 500ms ease-out both' }}>
      <span className="pointer-events-none absolute inset-[0.4cqw]" style={{ border: stitch(c), borderRadius: '0.9cqw' }} />
      <span className="shrink-0 rounded-full" style={{ width: `${size * 0.45}cqw`, height: `${size * 0.45}cqw`, background: c.accent, boxShadow: `0 0 1.2cqw ${c.accent}` }} />
      <div className="flex min-w-0 flex-col">
        <span className="truncate" style={{ fontFamily: c.heading, fontSize: `${size * 1.05}cqw`, fontWeight: 700, lineHeight: 1.1, color: c.text }}>{word(p.title, 'Name')}</span>
        {p.subtitle && <span className="truncate" style={{ fontFamily: c.heading, fontStyle: 'italic', fontSize: `${Math.max(1.2, size * 0.55)}cqw`, color: c.primary }}>{String(p.subtitle)}</span>}
      </div>
    </div>
  );
}

/** A speech bubble with a tail, the word in the heading face. */
function Moment({ c, p }: ArtProps) {
  return (
    <div className="relative grid h-full w-full place-items-center">
      <span className="relative max-w-full px-[2.2cqw] py-[1cqw] text-center" style={{ fontFamily: c.heading, fontSize: `${sizeOf(p, 4)}cqw`, fontWeight: 700, lineHeight: 1.05, color: c.background, background: c.accent, borderRadius: '2cqw', boxShadow: '0 0.8cqw 2cqw rgba(0,0,0,.45)', animation: 'wr-in 400ms ease-out both' }}>
        {word(p.text)}
        <span className="absolute" style={{ left: '18%', bottom: '-1.4cqw', width: 0, height: 0, borderLeft: '1.2cqw solid transparent', borderRight: '1.2cqw solid transparent', borderTop: `1.6cqw solid ${c.accent}` }} />
      </span>
    </div>
  );
}

/**
 * The stinger: lamp light blooms from the centre in three warm rings (lamp,
 * wood, room), holds over the cut, then closes the same way. The room ring
 * covers the canvas from 36% to 64% of the length.
 */
function Stinger({ c, ms }: { c: ArtColors; ms: number }) {
  const rings = [
    { color: c.accent, inAt: 28, outAt: 72 },
    { color: c.surface, inAt: 32, outAt: 68 },
    { color: c.background, inAt: 36, outAt: 64 },
  ];
  const css = rings.map((r, i) => crossKeyframes(`wr-st-${i}`, r.inAt, r.outAt, 'scale(0)', 'scale(0)').replace(/translate\(0,0\)/g, 'scale(1)')).join('');
  return (
    <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center overflow-hidden" aria-hidden>
      <style>{css}</style>
      {rings.map((r, i) => (
        <span key={i} className="absolute rounded-full" style={{ width: '130cqw', height: '130cqw', background: i === 2 ? `radial-gradient(circle, ${mix(c.accent, r.color, 35)} 0%, ${r.color} 45%)` : r.color, animation: `wr-st-${i} ${ms}ms cubic-bezier(.7,0,.3,1) both`, zIndex: i }} />
      ))}
    </div>
  );
}

export const WARM_ROOM_ART: PackArtSet = { keyframes: KEYFRAMES, Sky, Frame, Sign, Bar, LowerThird, Moment, Stinger };
