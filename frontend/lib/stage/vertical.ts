import { PLACEMENT, type Layer, type Placement, type Scene } from './scene';

/**
 * The 9:16 version of a scene, built from the landscape one ("sync from
 * landscape", StreamYard's portrait approach; docs/setups/02 and 08). Rules:
 *   - Full-canvas backgrounds fill the tall canvas.
 *   - People go in the phone-safe box: the platform's own UI covers about the
 *     top 13% and the bottom 25% of a 1080x1920 frame (docs/setups/08 §4), and
 *     the people grid lays itself out for the tall box (stacked, 2-up...).
 *   - A full-canvas screen share or nested scene keeps 16:9 as a band.
 *   - Titles, lower thirds, widgets and small media keep their width share and
 *     their look (sizes follow the canvas width), anchored to the safe edge
 *     they were nearest to, so nothing sits under TikTok's or Shorts' buttons.
 * Positions stay in percent of the canvas, so the renderer is unchanged.
 */

export type CanvasFormat = 'landscape' | 'portrait';
export const CANVAS: Record<CanvasFormat, { w: number; h: number }> = {
  landscape: { w: 1920, h: 1080 },
  portrait: { w: 1080, h: 1920 },
};
/** Phone-safe area of a 9:16 frame, percent of the canvas. */
export const PORTRAIT_SAFE = { top: 13, bottom: 25, side: 2.5 } as const;

/** Landscape heights in % become this many % of the tall canvas at the same width scale (1080/1920 squared). */
const HEIGHT_SCALE = (1080 / 1920) * (1080 / 1920);
const BAND_H = 100 * HEIGHT_SCALE; // a full-width 16:9 band, in % of the tall canvas

const fullCanvas = (l: Layer) => l.x <= 1 && l.y <= 1 && l.w >= 98 && l.h >= 98;
const BACKDROPS: readonly Layer['type'][] = ['color', 'image', 'video', 'slideshow'];

/** Where a landscape layer goes on the 9:16 canvas when nobody placed it by hand. */
export function placeLayer(l: Layer): Layer {
  const safeTop = PORTRAIT_SAFE.top;
  const safeBottom = 100 - PORTRAIT_SAFE.bottom;
  const safeH = safeBottom - safeTop;
  if (l.type === 'audio' || l.type === 'desktop') return l;
  if (fullCanvas(l) && BACKDROPS.includes(l.type)) return { ...l, x: 0, y: 0, w: 100, h: 100 };
  if (l.type === 'grid') {
    const side = PORTRAIT_SAFE.side;
    return { ...l, x: side, y: safeTop, w: 100 - side * 2, h: safeH };
  }
  if (fullCanvas(l)) return { ...l, x: 0, y: safeTop + (safeH - BAND_H) / 2, w: 100, h: BAND_H };
  if (l.type === 'person') {
    // A named seat keeps its place in the frame, mapped into the safe box.
    return { ...l, y: safeTop + (l.y / 100) * safeH, h: (l.h / 100) * safeH };
  }
  const h = l.h * HEIGHT_SCALE;
  const nearBottom = l.y + l.h / 2 > 50;
  const y = nearBottom ? safeBottom - (100 - (l.y + l.h)) * HEIGHT_SCALE - h : safeTop + l.y * HEIGHT_SCALE;
  return { ...l, y, h };
}

/** The scene as drawn on a 9:16 canvas: the automatic placement, with the host's own moves on top. */
export function verticalScene(scene: Scene): Scene {
  const own = scene.vertical ?? {};
  return {
    ...scene,
    layers: scene.layers.map((l) => ({ ...placeLayer(l), ...(own[l.id] ?? {}) })),
    // Scene sources draw their child inside a 16:9 band, so children stay landscape.
    nested: scene.nested,
  };
}

const same = (a: unknown, b: unknown) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.001 : JSON.stringify(a) === JSON.stringify(b));

/**
 * Writes an edited 9:16 view back onto the real scene. Everything except
 * placement (props, name, order, added or removed layers) is shared by both
 * canvases (Streamlabs dual output: same sources, own placement). A placement
 * field is stored as an override only where it differs from the automatic
 * placement, so untouched layers keep following the landscape scene.
 */
export function fromVertical(real: Scene | undefined, edited: Scene): Scene {
  if (!real) return { ...edited, vertical: undefined };
  const own: Record<string, Placement> = {};
  const layers = edited.layers.map((v) => {
    const r = real.layers.find((l) => l.id === v.id);
    if (!r) return v; // added on the 9:16 canvas: the landscape scene starts from the same numbers
    const base: Layer = { ...v };
    PLACEMENT.forEach((k) => { (base as unknown as Record<string, unknown>)[k] = r[k]; });
    const auto = placeLayer(base);
    const diff: Placement = {};
    PLACEMENT.forEach((k) => { if (!same(v[k], auto[k])) (diff as Record<string, unknown>)[k] = v[k]; });
    if (Object.keys(diff).length) own[v.id] = diff;
    return base;
  });
  return { ...real, ...edited, layers, nested: real.nested, vertical: Object.keys(own).length ? own : undefined };
}

/** Back to fully automatic: the 9:16 canvas follows the landscape scene again. */
export const syncFromLandscape = (scene: Scene): Scene => ({ ...scene, vertical: undefined });
