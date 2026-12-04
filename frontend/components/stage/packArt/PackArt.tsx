'use client';

import { brandColor, brandFont, type Brand } from '@/lib/stage/brand';
import type { Layer } from '@/lib/stage/scene';
import { isStingerArt } from '@/lib/packs/art';
import { NV_KEYFRAMES, NeonBar, NeonFrame, NeonLowerThird, NeonMoment, NeonSign, NeonSky, type ArtColors } from './NeonVice';
import { NeonSlash } from './NeonSlash';

/**
 * Draws a show pack's art by id (lib/packs/art.ts). Packs are data: a scene
 * names a piece and its colours as brand tokens, and only code that ships
 * with Cue draws it, so the stream renderer never runs a pack's own script.
 */

export function artColors(brand: Brand): ArtColors {
  return { accent: brandColor('@accent', brand), primary: brandColor('@primary', brand), background: brandColor('@background', brand), text: brandColor('@text', brand), heading: brandFont('@heading', brand) };
}

const Keyframes = () => <style>{NV_KEYFRAMES}</style>;

/** An `art` widget layer. */
export function PackArt({ layer, brand }: { layer: Layer; brand: Brand }) {
  const p = layer.props;
  const c = artColors(brand);
  const piece = (() => {
    switch (String(p.art)) {
      case 'neonVice.sky': return <NeonSky c={c} night={p.variant === 'night'} />;
      case 'neonVice.frame': return <NeonFrame c={c} />;
      case 'neonVice.sign': return <NeonSign c={c} p={p} />;
      case 'neonVice.bar': return <NeonBar c={c} p={p} />;
      default: return null;
    }
  })();
  return <div className="relative h-full w-full"><Keyframes />{piece}</div>;
}

/** The lower third or moment in a pack's style; null when the style is Cue's plain one. */
export function styledGraphic(kind: 'lowerThird' | 'moment', layer: Layer, brand: Brand) {
  const style = String(layer.props.style ?? brand.graphics ?? 'plain');
  if (style !== 'neon') return null;
  const c = artColors(brand);
  return <div className="relative h-full w-full"><Keyframes />{kind === 'lowerThird' ? <NeonLowerThird c={c} p={layer.props} /> : <NeonMoment c={c} p={layer.props} />}</div>;
}

/** A procedural stinger over the whole canvas for `ms`, or null when the art is unknown. */
export function PackStinger({ art, ms, brand, playKey }: { art: string; ms: number; brand: Brand; playKey: number }) {
  if (!isStingerArt(art)) return null;
  return <NeonSlash key={playKey} c={artColors(brand)} ms={ms} />;
}
