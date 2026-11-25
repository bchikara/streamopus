import type { Scene } from './scene';
import type { Brand } from './brand';
import { readShow, type MomentCue, type ShowState } from './show';
import type { CanvasFormat } from './vertical';

/**
 * The overlay link page's data (backend services/overlayFeed.ts OverlayState):
 * the on-air scene's graphics only, its brand, the on-air show and the server
 * clock. The server already filtered and cleaned it, so this only checks the shape.
 */

export interface OverlayView { scene: Scene | null; brand: Brand | null; show: ShowState | null; serverNow: number; live: boolean }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export function readOverlay(raw: unknown): OverlayView | null {
  if (!isObj(raw)) return null;
  const scene = isObj(raw.scene) && Array.isArray(raw.scene.layers) ? (raw.scene as unknown as Scene) : null;
  return {
    scene,
    brand: isObj(raw.brand) && isObj(raw.brand.colors) ? (raw.brand as unknown as Brand) : null,
    show: readShow(raw.show),
    serverNow: typeof raw.serverNow === 'number' && Number.isFinite(raw.serverNow) ? raw.serverNow : Date.now(),
    live: raw.live === true,
  };
}

/** A fired moment pushed to the overlay (socket overlay-moment), timed on this page's clock. */
export function readOverlayMoment(raw: unknown, now: number): MomentCue | null {
  if (!isObj(raw) || typeof raw.id !== 'string' || typeof raw.text !== 'string') return null;
  const ms = typeof raw.ms === 'number' && Number.isFinite(raw.ms) ? Math.min(15_000, Math.max(500, raw.ms)) : 3000;
  return { id: raw.id, text: raw.text.slice(0, 60), until: now + ms };
}

/** `?format=portrait|square` for a vertical or square browser source; landscape otherwise. */
export function overlayFormat(asked: string | null): CanvasFormat {
  return asked === 'portrait' || asked === 'square' ? asked : 'landscape';
}

/** Browser source size for each canvas, as OBS asks for it. */
export const OVERLAY_SIZE: Record<CanvasFormat, { w: number; h: number }> = {
  landscape: { w: 1920, h: 1080 },
  portrait: { w: 1080, h: 1920 },
  square: { w: 1080, h: 1080 },
};
