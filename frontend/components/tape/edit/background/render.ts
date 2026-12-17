import { SEG_SIZE, hexRgb, type PictureBackground } from '@/lib/edit/background';
import { coverImage, framingAffine, keyUniforms, tileBlurSigma } from '@/lib/edit/backgroundView';
import { colorNeutral, placement } from '@/lib/edit/picture';
import { displayTurn, filterSpec } from '@/lib/edit/pictureDisplay';
import { knownKind, videoTurn, type TurnPoints } from '@/lib/edit/videoTurn';
import { amountOf, type Lut } from '@/lib/edit/looks';
import { channelsNeutral, effectPlan, effectsNeutral, gradeTables, secondaryLut, secondaryNeutral } from '@/lib/edit/grade';
import { drawEffects } from './effects';
import { lutNow } from '@/lib/edit/looksApi';
import { assetUrl } from '@/lib/stage/assets';
import type { PictureLook } from '../picture/PictureFrame';
import { drawBackground, type DrawSpec } from './compositor';
import { loadSegmenter, maskAt, segmenterState } from './segmenter';

/**
 * A person's picture with their background removed, drawn for a tile of `w` x `h` device pixels from the video
 * element playing their file: the numbers (lib/edit/backgroundView.ts), the mask (segmenter.ts) and the
 * compositor (compositor.ts). Used by the preview tile (BackgroundLayer.tsx) and by anything that paints tiles
 * itself (picture/draw.ts, for a transition's two sides). Returns null when it cannot draw yet (the segmenter
 * is loading, WebGL2 is missing): the caller shows the plain picture.
 *
 * A camera with a look (lib/edit/looks.ts) and no background removed is drawn here too, with no mask: the look is
 * a 3D LUT, which a CSS or SVG filter cannot apply, so the compositor's colour pass draws the whole picture.
 */

/** This browser's curve for the element's source as a 256-entry table (lib/edit/videoTurn.ts), one per curve. */
const turnTables = new Map<TurnPoints, number[]>();
export function turnTable(el: HTMLVideoElement): number[] {
  const points = videoTurn(knownKind(el.currentSrc) ?? 'h264').points;
  let table = turnTables.get(points);
  if (!table) { table = Array.from({ length: 256 }, (_, i) => displayTurn(i / 255, points)); turnTables.set(points, table); }
  return table;
}
const SAME = Array.from({ length: 256 }, (_, i) => i / 255);
/** The shared screen's tile colour (backend pictureFilter.ts TILE_COLOR), as the file's values. */
const TILE: [number, number, number] = [0x2b / 255, 0x2e / 255, 0x33 / 255];
const graded = new Map<string, { tables: [number[], number[], number[]] | null; hsl: { key: string; lut: Lut } | null }>();
const MODES = { blur: 0, color: 1, image: 2, canvas: 3 } as const;
const images = new Map<string, HTMLImageElement>();

/** The background a look draws, when it has one (cameras only). */
export const backgroundOfLook = (look: PictureLook | null): PictureBackground | undefined => (look?.kind === 'camera' ? look.picture?.bg : undefined);
/** True when a tile is drawn by this file: a removed background or a look (cameras only), a grade or effects (any picture). */
export const drawnByCompositor = (look: PictureLook | null): boolean => Boolean(look && ((look.kind === 'camera' && (look.picture?.bg || look.picture?.look)) || gradeOf(look) || !effectsNeutral(look.picture?.effects)));

/** The grade's tables and secondary LUT for a tile (lib/edit/grade.ts), kept per setting; null when it has none. */
function gradeOf(look: PictureLook): { tables: [number[], number[], number[]] | null; hsl: { key: string; lut: Lut } | null } | null {
  const g = look.picture?.grade;
  if (!g) return null;
  const key = JSON.stringify(g);
  let out = graded.get(key);
  if (!out) {
    out = {
      tables: channelsNeutral(g) ? null : gradeTables(g).map((t) => t.map((v) => v / 255)) as [number[], number[], number[]],
      hsl: g.hsl && !secondaryNeutral(g.hsl) ? { key: `hsl:${JSON.stringify(g.hsl)}`, lut: secondaryLut(g.hsl) } : null,
    };
    if (graded.size > 32) graded.clear();
    graded.set(key, out);
  }
  return out.tables || out.hsl ? out : null;
}

/** The compositor's look for a tile; undefined while an imported LUT is still loading. */
function lookSpec(look: PictureLook): { key: string; lut: NonNullable<ReturnType<typeof lutNow>>; amount: number } | null | undefined {
  const ref = look.kind === 'camera' ? look.picture?.look : undefined;
  if (!ref) return null;
  const lut = lutNow(ref.id);
  return lut ? { key: ref.id, lut, amount: amountOf(ref) } : undefined;
}

function imageFor(src: string | undefined): HTMLImageElement | null {
  if (!src) return null;
  let img = images.get(src);
  if (!img) {
    img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = assetUrl(src);
    images.set(src, img);
  }
  return img.complete && img.naturalWidth ? img : null;
}

export function renderLook(el: HTMLVideoElement, look: PictureLook, w: number, h: number): HTMLCanvasElement | null {
  const bg = backgroundOfLook(look);
  const grade = lookSpec(look);
  const extra = gradeOf(look);
  const plan = effectPlan(look.picture?.effects, h);
  const fx = !effectsNeutral(look.picture?.effects);
  // A look still loading: a removed background is drawn without it meanwhile; a look alone waits (the plain tile shows).
  if ((!bg && !grade && !extra && !fx) || (grade === undefined && !bg) || !el.videoWidth || el.readyState < 2 || w < 2 || h < 2) return null;
  const src = { w: el.videoWidth, h: el.videoHeight };
  const p = look.picture;
  const screen = look.kind === 'screen';
  const place = placement(p, src, { w, h }, screen ? 'contain' : 'cover', look.zoom, { fx: look.fx, fy: look.fy });
  let mask: Uint8Array | null = null;
  if (bg && bg.method !== 'key') {
    if (segmenterState() !== 'ready') { void loadSegmenter(); return null; }
    mask = maskAt(el.currentSrc || el.src, Math.round(el.currentTime * 30), el);
    if (!mask) return null;
  }
  const image = bg?.mode === 'image' ? imageFor(bg.image) : null;
  const k = bg ? keyUniforms(bg) : null;
  const spec = p && !colorNeutral(p) ? filterSpec(p, true) : null;
  const draw: DrawSpec = {
    video: el, vw: src.w, vh: src.h, w, h,
    affine: framingAffine(place, p, src),
    // An image still loading shows the colour behind it for a moment.
    // No background removed (a look alone): no mask, so the picture covers the tile whole.
    mode: !bg ? MODES.color : bg.mode === 'image' && !image ? MODES.color : MODES[bg.mode],
    mask, maskSize: SEG_SIZE,
    key: k && bg?.key ? { uv: k.uv, similarity: bg.key.similarity, smoothness: bg.key.smoothness, spill: bg.key.spill, blue: k.blue } : null,
    color: spec ? { tables: spec.first, matrix: spec.matrix } : null,
    look: grade ?? null,
    grade: extra,
    outside: screen,
    // With effects the turn comes after them (effects.ts).
    turn: fx ? SAME : turnTable(el),
    bg: screen ? TILE : (bg?.mode === 'color' && bg.color ? hexRgb(bg.color) : [18, 19, 22]).map((v) => v / 255) as [number, number, number],
    image, imageCover: image ? coverImage({ w: image.naturalWidth, h: image.naturalHeight }, { w, h }) : null,
    sigma: bg ? tileBlurSigma(bg, h) / place.scale : 1,
  };
  const out = drawBackground(draw);
  return out && fx ? drawEffects(out, w, h, plan, turnTable(el)) : out;
}
