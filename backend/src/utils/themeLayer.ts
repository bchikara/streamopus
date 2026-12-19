import { IMPORT_SLOTS } from './packManifest';
import { bool, colour, oneOf } from './sceneFields';

/**
 * The `theme` layer (docs/THEME_PACKS.md 5.3): one screen of an imported show
 * pack. It names the pack version by its key and the slot; the renderer draws
 * it in the sandboxed pack frame on PACK_CONTENT_ORIGIN. `still` and `loop`
 * are the pack's own files shown instead when the frame is too slow or does
 * not start. Which keys a setup may hold is checked against its workspace on
 * save (services/packs/setupLayers.ts). Pure.
 */

const packPath = (v: unknown): string => (typeof v === 'string' && /^[\w-]+(\.[\w-]+)*(\/[\w-]+(\.[\w-]+)*)*$/.test(v) && v.length <= 200 ? v : '');

export function themeLayerProps(p: Record<string, unknown>): Record<string, string | number | boolean> {
  return {
    key: typeof p.key === 'string' && /^[0-9a-f]{32}$/.test(p.key) ? p.key : '',
    slot: oneOf(p.slot, IMPORT_SLOTS, 'startingSoon'),
    overlay: bool(p.overlay, false),
    palette: typeof p.palette === 'string' && /^[\w-]{1,40}$/.test(p.palette) ? p.palette : '',
    still: packPath(p.still),
    loop: packPath(p.loop),
    background: colour(p.background, '#0A0A0A'),
  };
}
