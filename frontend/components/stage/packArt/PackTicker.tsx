'use client';

import type { CSSProperties } from 'react';
import type { Layer } from '@/lib/stage/scene';
import type { PackArtName } from '@/lib/packs/art';
import { mix, sizeOf, word, type ArtColors } from './kit';

/**
 * A ticker in a show pack's style (docs/THEME_PACKS.md 8b): the Show panel's
 * ticker and a pack scene's own one take the band, type and edge of the pack
 * whose `graphics` the brand names, so a pack switch or a palette restyles
 * them with the lower third and moment. Pattern: broadcast packages (one
 * graphics family for straps, bugs and crawls). Only transform animates.
 */

interface TickerLook {
  band: (c: ArtColors) => string;
  ink: (c: ArtColors) => string;
  font: 'heading' | 'body';
  upper?: boolean;
  edge: (c: ArtColors) => CSSProperties;
  /** A short accent block at the start of the band (the "bug"). */
  tag: (c: ArtColors) => CSSProperties;
}

const LOOKS: Record<PackArtName, TickerLook> = {
  neonVice: {
    band: (c) => mix(c.background, 'transparent', 82), ink: (c) => c.text, font: 'heading', upper: true,
    edge: (c) => ({ boxShadow: `inset 0 0.2cqw 0 ${c.accent}, inset 0 -0.2cqw 0 ${c.primary}, 0 0 1.2cqw ${mix(c.accent, 'transparent', 40)}` }),
    tag: (c) => ({ background: `linear-gradient(90deg, ${c.accent}, ${c.primary})`, transform: 'skewX(-18deg)', width: '3cqw', marginLeft: '-0.6cqw' }),
  },
  samuraiDawn: {
    band: (c) => mix(c.surface, 'transparent', 94), ink: (c) => c.text, font: 'heading',
    edge: (c) => ({ boxShadow: `inset 0 -0.25cqw 0 ${mix(c.text, 'transparent', 70)}` }),
    tag: (c) => ({ background: c.accent, width: '2.2cqw', borderRadius: '0.3cqw', margin: '0.9cqw 0.8cqw' }),
  },
  inkSteel: {
    band: (c) => c.accent, ink: (c) => c.background, font: 'heading', upper: true,
    edge: (c) => ({ boxShadow: `inset 0 0.35cqw 0 ${c.background}, inset 0 -0.35cqw 0 ${c.background}` }),
    tag: (c) => ({ background: c.primary, width: '3cqw', transform: 'skewX(-12deg)', boxShadow: `0.3cqw 0 0 ${c.background}` }),
  },
  cleanStudio: {
    band: (c) => mix(c.background, 'transparent', 96), ink: (c) => c.text, font: 'body',
    edge: (c) => ({ boxShadow: `inset 0 0.12cqw 0 ${c.accent}` }),
    tag: (c) => ({ background: c.accent, width: '0.5cqw' }),
  },
  warmRoom: {
    band: (c) => mix(c.surface, 'transparent', 92), ink: (c) => c.text, font: 'body',
    edge: (c) => ({ borderRadius: '99cqw', boxShadow: `inset 0 0 0 0.15cqw ${mix(c.accent, 'transparent', 60)}`, margin: '0 1cqw' }),
    tag: (c) => ({ background: c.accent, width: '1.6cqw', height: '1.6cqw', alignSelf: 'center', borderRadius: '99cqw', margin: '0 0.6cqw 0 1cqw' }),
  },
  signal: {
    band: (c) => mix(c.surface, 'transparent', 92), ink: (c) => c.text, font: 'body', upper: true,
    edge: (c) => ({ boxShadow: `inset 0 0.25cqw 0 ${c.primary}` }),
    tag: (c) => ({ background: c.accent, width: '4cqw' }),
  },
};

export function PackTicker({ name, c, p, id }: { name: PackArtName; c: ArtColors; p: Layer['props']; id: string }) {
  const look = LOOKS[name];
  const anim = `cue-pt-${id.replace(/[^\w-]/g, '')}`;
  const size = sizeOf(p, 1.8);
  return (
    <div data-pack-ticker={name} className="relative flex h-full w-full items-stretch overflow-hidden" style={{ background: look.band(c), ...look.edge(c) }}>
      <style>{`@keyframes ${anim}{from{transform:translateX(100cqw)}to{transform:translateX(-100%)}}`}</style>
      <span aria-hidden className="relative z-10 shrink-0" style={look.tag(c)} />
      <span className="relative flex min-w-0 flex-1 items-center overflow-hidden">
        <span className="whitespace-nowrap" style={{ fontFamily: look.font === 'heading' ? c.heading : c.body, fontSize: `${size}cqw`, fontWeight: 700, letterSpacing: look.upper ? '0.04em' : undefined, textTransform: look.upper ? 'uppercase' : undefined, color: look.ink(c), animation: `${anim} ${Number(p.speed) || 30}s linear infinite` }}>
          {word(p.text, 'Your message scrolls here')}
        </span>
      </span>
    </div>
  );
}
