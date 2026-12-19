import { PLACEMENT, type Layer, type Placement, type Scene } from './scene';

/**
 * The 9:16 and 1:1 versions of a scene, built from the landscape one ("sync
 * from landscape", StreamYard's portrait approach; docs/setups/02 and 08).
 * Square uses the same rules with a small title-safe margin instead of the
 * phone bands. Rules, for 9:16:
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

export type CanvasFormat = 'landscape' | 'portrait' | 'square';
/** Canvases a scene can be drawn on besides its own landscape one. */
export type OtherFormat = Exclude<CanvasFormat, 'landscape'>;
export const CANVAS: Record<CanvasFormat, { w: number; h: number }> = {
  landscape: { w: 1920, h: 1080 },
  portrait: { w: 1080, h: 1920 },
  square: { w: 1080, h: 1080 },
};
/** Phone-safe area of a 9:16 frame, percent of the canvas. */
export const PORTRAIT_SAFE = { top: 13, bottom: 25, side: 2.5 } as const;
/** Square feed posts have no app UI on top; a small title-safe margin (EBU R95 style) is enough. */
export const SQUARE_SAFE = { top: 4, bottom: 4, side: 2.5 } as const;
const SAFE: Record<OtherFormat, { top: number; bottom: number; side: number }> = { portrait: PORTRAIT_SAFE, square: SQUARE_SAFE };
/** Where each canvas keeps its hand-placed layers on a scene. */
export const OVERRIDES: Record<OtherFormat, 'vertical' | 'square'> = { portrait: 'vertical', square: 'square' };

const fullCanvas = (l: Layer) => l.x <= 1 && l.y <= 1 && l.w >= 98 && l.h >= 98;
const BACKDROPS: readonly Layer['type'][] = ['color', 'image', 'video', 'slideshow'];

/** Where a landscape layer goes on another canvas when nobody placed it by hand. */
export function placeLayer(l: Layer, format: OtherFormat = 'portrait'): Layer {
  const c = CANVAS[format];
  const safe = SAFE[format];
  // A landscape height in % becomes this many % of the target canvas at the same width scale.
  const scale = ((c.w / 1920) * 1080) / c.h;
  const band = 100 * scale; // a full-width 16:9 band
  const safeTop = safe.top;
  const safeBottom = 100 - safe.bottom;
  const safeH = safeBottom - safeTop;
  if (l.type === 'audio' || l.type === 'desktop') return l;
  if (fullCanvas(l) && BACKDROPS.includes(l.type)) return { ...l, x: 0, y: 0, w: 100, h: 100 };
  if (l.type === 'grid') return { ...l, x: safe.side, y: safeTop, w: 100 - safe.side * 2, h: safeH };
  if (fullCanvas(l)) return { ...l, x: 0, y: safeTop + (safeH - band) / 2, w: 100, h: band };
  // A named seat keeps its place in the frame, mapped into the safe box.
  if (l.type === 'person') return { ...l, y: safeTop + (l.y / 100) * safeH, h: (l.h / 100) * safeH };
  const h = l.h * scale;
  const nearBottom = l.y + l.h / 2 > 50;
  const y = nearBottom ? safeBottom - (100 - (l.y + l.h)) * scale - h : safeTop + l.y * scale;
  return { ...l, y, h };
}

/** The scene as drawn on another canvas: the automatic placement, with the host's own moves for that canvas on top. */
export function canvasScene(scene: Scene, format: OtherFormat): Scene {
  const own = scene[OVERRIDES[format]] ?? {};
  return { ...scene, layers: scene.layers.map((l) => ({ ...placeLayer(l, format), ...(own[l.id] ?? {}) })), nested: scene.nested };
}

/** The scene as drawn on the 9:16 canvas. */
export const verticalScene = (scene: Scene): Scene => canvasScene(scene, 'portrait');

const same = (a: unknown, b: unknown) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.001 : JSON.stringify(a) === JSON.stringify(b));

/**
 * Writes an edited view of another canvas back onto the real scene.
 * Everything except placement (props, name, order, added or removed layers)
 * is shared by all canvases (Streamlabs dual output: same sources, own
 * placement). A placement field is stored as an override only where it
 * differs from the automatic placement, so untouched layers keep following
 * the landscape scene.
 */
export function fromCanvas(real: Scene | undefined, edited: Scene, format: OtherFormat): Scene {
  const key = OVERRIDES[format];
  if (!real) return { ...edited, [key]: undefined };
  const own: Record<string, Placement> = {};
  const layers = edited.layers.map((v) => {
    const r = real.layers.find((l) => l.id === v.id);
    if (!r) return v; // added on this canvas: the landscape scene starts from the same numbers
    const base: Layer = { ...v };
    PLACEMENT.forEach((k) => { (base as unknown as Record<string, unknown>)[k] = r[k]; });
    const auto = placeLayer(base, format);
    const diff: Placement = {};
    PLACEMENT.forEach((k) => { if (!same(v[k], auto[k])) (diff as Record<string, unknown>)[k] = v[k]; });
    if (Object.keys(diff).length) own[v.id] = diff;
    return base;
  });
  return { ...real, ...edited, layers, nested: real.nested, vertical: real.vertical, square: real.square, [key]: Object.keys(own).length ? own : undefined };
}
export const fromVertical = (real: Scene | undefined, edited: Scene): Scene => fromCanvas(real, edited, 'portrait');

/** Back to fully automatic on that canvas: it follows the landscape scene again. */
export const syncFromLandscape = (scene: Scene, format: OtherFormat = 'portrait'): Scene => ({ ...scene, [OVERRIDES[format]]: undefined });
