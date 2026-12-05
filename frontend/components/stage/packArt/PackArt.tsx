'use client';

import { brandColor, brandFont, type Brand } from '@/lib/stage/brand';
import type { Layer } from '@/lib/stage/scene';
import { STYLE_ART, isPackArtName, isStingerArt, type PackArtName } from '@/lib/packs/art';
import type { ArtColors, PackArtSet } from './kit';
import { NV_KEYFRAMES, NeonBar, NeonFrame, NeonLowerThird, NeonMoment, NeonSign, NeonSky } from './NeonVice';
import { NeonSlash } from './NeonSlash';
import { SAMURAI_DAWN_ART } from './SamuraiDawn';
import { INK_STEEL_ART } from './InkSteel';
import { CLEAN_STUDIO_ART } from './CleanStudio';
import { WARM_ROOM_ART } from './WarmRoom';
import { SIGNAL_ART } from './Signal';
import { PackTicker } from './PackTicker';
import { blankHandle } from '@/lib/stage/placeholderHandle';

/**
 * Draws a show pack's art by id (lib/packs/art.ts). Packs are data: a scene
 * names a piece and its colours as brand tokens, and only code that ships
 * with Cue draws it, so the stream renderer never runs a pack's own script.
 * Each pack's art is one set (components/stage/packArt/kit.tsx PackArtSet).
 */

const NEON_VICE_ART: PackArtSet = { keyframes: NV_KEYFRAMES, Sky: NeonSky, Frame: NeonFrame, Sign: NeonSign, Bar: NeonBar, LowerThird: NeonLowerThird, Moment: NeonMoment, Stinger: NeonSlash };

const ART_SETS: Record<PackArtName, PackArtSet> = {
  neonVice: NEON_VICE_ART,
  samuraiDawn: SAMURAI_DAWN_ART,
  inkSteel: INK_STEEL_ART,
  cleanStudio: CLEAN_STUDIO_ART,
  warmRoom: WARM_ROOM_ART,
  signal: SIGNAL_ART,
};

/** The art set an id (`<pack art>.<piece>`) belongs to. */
function setOf(id: string): PackArtSet | null {
  const name = id.split('.')[0];
  return isPackArtName(name) ? ART_SETS[name] : null;
}

export function artColors(brand: Brand): ArtColors {
  return {
    accent: brandColor('@accent', brand), primary: brandColor('@primary', brand), background: brandColor('@background', brand), surface: brandColor('@surface', brand), text: brandColor('@text', brand),
    heading: brandFont('@heading', brand), body: brandFont('@body', brand),
  };
}

/** An `art` widget layer. A handle bar with no real handle (empty or the packs' stand-in) draws nothing outside the editor (lib/stage/placeholderHandle.ts). */
export function PackArt({ layer, brand, edit = false }: { layer: Layer; brand: Brand; edit?: boolean }) {
  const p = layer.props;
  const id = String(p.art);
  const set = setOf(id);
  if (!set) return null;
  const c = artColors(brand);
  const piece = id.split('.')[1];
  return (
    <div className="relative h-full w-full">
      <style>{set.keyframes}</style>
      {piece === 'sky' && <set.Sky c={c} night={p.variant === 'night'} />}
      {piece === 'frame' && <set.Frame c={c} />}
      {piece === 'sign' && <set.Sign c={c} p={p} />}
      {piece === 'bar' && (edit || !blankHandle(p.text)) && <set.Bar c={c} p={p} />}
    </div>
  );
}

/** The pack art set a graphic is drawn in: the layer's own style, else the brand's; null for Cue's plain look. */
function styleArt(layer: Layer, brand: Brand): PackArtName | null {
  const style = String(layer.props.style ?? brand.graphics ?? 'plain');
  return Object.hasOwn(STYLE_ART, style) ? STYLE_ART[style as keyof typeof STYLE_ART] : null;
}

/** A ticker (the Show panel's or a scene's own) in the pack's style; null when the style is Cue's plain one. */
export function styledTicker(layer: Layer, brand: Brand) {
  const name = styleArt(layer, brand);
  return name ? <PackTicker name={name} c={artColors(brand)} p={layer.props} id={layer.id} /> : null;
}

/** The lower third or moment in a pack's style; null when the style is Cue's plain one. */
export function styledGraphic(kind: 'lowerThird' | 'moment', layer: Layer, brand: Brand) {
  const name = styleArt(layer, brand);
  if (!name) return null;
  const set = ART_SETS[name];
  const c = artColors(brand);
  return <div className="relative h-full w-full"><style>{set.keyframes}</style>{kind === 'lowerThird' ? <set.LowerThird c={c} p={layer.props} /> : <set.Moment c={c} p={layer.props} />}</div>;
}

/** A procedural stinger over the whole canvas for `ms`, or null when the art is unknown. */
export function PackStinger({ art, ms, brand, playKey }: { art: string; ms: number; brand: Brand; playKey: number }) {
  if (!isStingerArt(art)) return null;
  const set = setOf(art);
  if (!set) return null;
  return <set.Stinger key={playKey} c={artColors(brand)} ms={ms} />;
}
