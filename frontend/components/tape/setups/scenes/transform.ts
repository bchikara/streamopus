import type { Layer } from '@/lib/stage/scene';

/**
 * The Transform menu from Streamlabs Desktop and OBS (docs/setups/07): each
 * action returns the change to apply. Positions are percent of a 16:9 canvas,
 * so aspect maths converts through pixels of a 1600x900 frame.
 */

export type TransformAction = 'reset' | 'fit' | 'stretch' | 'center' | 'centerH' | 'centerV' | 'flipH' | 'flipV' | 'rotCW' | 'rotCCW' | 'rot180';

export const TRANSFORM_ITEMS: Array<{ action: TransformAction; label: string }> = [
  { action: 'reset', label: 'Reset transform' }, { action: 'fit', label: 'Fit to screen' }, { action: 'stretch', label: 'Stretch to screen' },
  { action: 'center', label: 'Centre' }, { action: 'centerH', label: 'Centre horizontally' }, { action: 'centerV', label: 'Centre vertically' },
  { action: 'flipH', label: 'Flip horizontal' }, { action: 'flipV', label: 'Flip vertical' },
  { action: 'rotCW', label: 'Rotate 90° clockwise' }, { action: 'rotCCW', label: 'Rotate 90° anticlockwise' }, { action: 'rot180', label: 'Rotate 180°' },
];

const norm = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

/** `canvas`: the canvas size in px (16:9 by default, 1080x1920 for the vertical canvas). */
export function transform(l: Layer, action: TransformAction, canvas: { w: number; h: number } = { w: 1600, h: 900 }): Partial<Layer> {
  switch (action) {
    case 'reset': return { rotation: 0, crop: { t: 0, r: 0, b: 0, l: 0 }, flipH: false, flipV: false };
    case 'stretch': return { x: 0, y: 0, w: 100, h: 100 };
    case 'fit': {
      const ratio = (l.w * canvas.w) / (l.h * canvas.h);
      const wide = ratio >= canvas.w / canvas.h;
      const w = wide ? 100 : ((canvas.h * ratio) / canvas.w) * 100;
      const h = wide ? ((canvas.w / ratio) / canvas.h) * 100 : 100;
      return { w, h, x: (100 - w) / 2, y: (100 - h) / 2 };
    }
    case 'center': return { x: (100 - l.w) / 2, y: (100 - l.h) / 2 };
    case 'centerH': return { x: (100 - l.w) / 2 };
    case 'centerV': return { y: (100 - l.h) / 2 };
    case 'flipH': return { flipH: !l.flipH };
    case 'flipV': return { flipV: !l.flipV };
    case 'rotCW': return { rotation: norm(l.rotation + 90) };
    case 'rotCCW': return { rotation: norm(l.rotation - 90) };
    case 'rot180': return { rotation: norm(l.rotation + 180) };
  }
}
