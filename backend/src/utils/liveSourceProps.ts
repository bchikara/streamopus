import { bool, num, oneOf } from './sceneFields';
import { CODE_LANGS, CODE_THEMES, LIVE_LIMITS, cleanCode, cleanLines, wrapDeg } from './liveSources';

/**
 * The saved look of a code or 3D source (widget kinds `code` and `model`),
 * cleaned with the scene rules. Only these kinds get these fields, so every
 * other widget is cleaned exactly as before. The 3D file must be one of Cue's
 * own model uploads (services/modelAssets.ts): the stream renderer loads it,
 * and only those are served with the headers a 3D loader needs.
 */

export const MODEL_SRC = /^\/api\/setups\/assets\/m-[0-9a-f-]{36}\.(glb|gltf)$/;

export function liveSourceProps(p: Record<string, unknown>): Record<string, string | number | boolean> {
  if (p.kind === 'code') {
    return {
      code: cleanCode(p.code), lang: oneOf(p.lang, CODE_LANGS, 'javascript'), theme: oneOf(p.theme, CODE_THEMES, 'dark'),
      lines: cleanLines(p.lines), numbers: bool(p.numbers, true),
    };
  }
  if (p.kind === 'model') {
    const src = typeof p.src === 'string' && MODEL_SRC.test(p.src) ? p.src : '';
    return {
      src, spin: bool(p.spin, false), yaw: wrapDeg(num(p.yaw, -1e6, 1e6, 30)),
      pitch: num(p.pitch, -LIVE_LIMITS.pitchMax, LIVE_LIMITS.pitchMax, 15), zoom: num(p.zoom, LIVE_LIMITS.zoomMin, LIVE_LIMITS.zoomMax, 1),
    };
  }
  return {};
}
