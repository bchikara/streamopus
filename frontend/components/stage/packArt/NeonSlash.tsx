'use client';

import type { ArtColors } from './NeonVice';

/**
 * Neon Vice's stinger: five leaning bands in the brand's colours sweep in
 * from the left one after another, a striped sun strikes on the last one,
 * then the bands leave to the right top first, so the colours show again on
 * the way out. The first band covers the canvas from 30% to 74% of the
 * length; the pack sets the scene cut at 50%. Transform and opacity only,
 * driven by CSS time so every renderer draws the same frame.
 */

const mix = (a: string, b: string, pct: number) => `color-mix(in srgb, ${a} ${pct}%, ${b})`;

/** Keyframes for band i of n: in by 30 + 3i percent (bottom first), starts leaving at 62 + 3(n-1-i) percent (top first). */
function bandKeyframes(i: number, n: number): string {
  const inAt = 30 + i * 3, leave = 62 + (n - 1 - i) * 3;
  return `@keyframes nv-band-${i}{0%{transform:translateX(-160%) skewX(-18deg)}${inAt}%{transform:translateX(0) skewX(-18deg)}${leave}%{transform:translateX(0) skewX(-18deg)}100%{transform:translateX(160%) skewX(-18deg)}}`;
}

const SUN = '@keyframes nv-sun{0%,40%{opacity:0;transform:scale(2.2)}48%{opacity:1;transform:scale(1)}52%{opacity:.3}56%,64%{opacity:1;transform:scale(1)}72%,100%{opacity:0;transform:scale(.7)}}';

export function NeonSlash({ c, ms }: { c: ArtColors; ms: number }) {
  const colors = [c.background, c.primary, mix(c.accent, '#FFD166', 30), c.accent, mix(c.accent, c.background, 55)];
  const n = colors.length;
  const stripes = 'linear-gradient(180deg, #000 0 50%, transparent 50% 56%, #000 56% 66%, transparent 66% 72%, #000 72% 82%, transparent 82% 88%, #000 88%)';
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden" aria-hidden>
      <style>{colors.map((_, i) => bandKeyframes(i, n)).join('') + SUN}</style>
      {colors.map((color, i) => (
        <div key={color + i} className="absolute" style={{ top: '-10%', bottom: '-10%', left: '-30%', right: '-30%', background: color, boxShadow: `0 0 3cqw ${c.accent}`, animation: `nv-band-${i} ${ms}ms cubic-bezier(.7,0,.3,1) both`, zIndex: i }} />
      ))}
      <div className="absolute inset-0 grid place-items-center" style={{ zIndex: n }}>
        <div className="rounded-full" style={{ width: '22cqw', height: '22cqw', background: `linear-gradient(180deg, ${mix(c.accent, '#FFD166', 25)}, ${c.accent})`, WebkitMaskImage: stripes, maskImage: stripes, boxShadow: `0 0 5cqw ${c.accent}`, animation: `nv-sun ${ms}ms linear both` }} />
      </div>
    </div>
  );
}
