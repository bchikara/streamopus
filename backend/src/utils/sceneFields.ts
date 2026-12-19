import { isColorToken } from './brandSchema';

/**
 * Field cleaners shared by the scene rules (utils/sceneSchema.ts) and the
 * Alerts layer (utils/alertLayer.ts): numbers clamped, text capped, colours
 * hex or a brand token, media Cue's own asset address or https. Pure.
 */

export const num = (v: unknown, min: number, max: number, dflt: number): number => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : dflt;
  return Math.min(max, Math.max(min, n));
};
export const str = (v: unknown, max: number, dflt = ''): string => (typeof v === 'string' ? v.slice(0, max) : dflt);
export const bool = (v: unknown, dflt: boolean): boolean => (typeof v === 'boolean' ? v : dflt);
/** A hex colour, or a brand token (`@accent`...) so the scene follows its brand kit (utils/brandSchema). */
export const colour = (v: unknown, dflt: string): string => (typeof v === 'string' && (/^#[0-9a-f]{3,8}$/i.test(v) || isColorToken(v)) ? v : dflt);
/** A file of an imported show pack version (`@pack/<key>/<path>`), served by the pack origin (services/packs/origin.ts). */
export const PACK_MEDIA = /^@pack\/[0-9a-f]{32}\/[\w-]+(\.[\w-]+)*(\/[\w-]+(\.[\w-]+)*)*$/;
export const media = (v: unknown): string => {
  const s = str(v, 500);
  // `@logo` is the brand kit's logo (utils/brandSchema).
  return s === '@logo' || /^\/api\/setups\/assets\/[\w.-]+$/.test(s) || PACK_MEDIA.test(s) || /^https:\/\/\S+$/.test(s) ? s : '';
};
export const oneOf = <T extends string>(v: unknown, options: readonly T[], dflt: T): T => (options.includes(v as T) ? (v as T) : dflt);
