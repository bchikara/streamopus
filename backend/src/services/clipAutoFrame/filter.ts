import type { FrameKey } from '../../utils/autoFrame';

/**
 * Auto-frame keys as ffmpeg crop expressions of `t` (CLIP seconds), so the face-tracked crop is
 * cut in the same single encode as the rest of the clip. The path is straight lines between keys
 * (utils/autoFrame frameAt, which the review preview plays): the first position plus, for every
 * key-to-key step, its size times how far through the step `t` is. A flat sum rather than nested
 * ifs, so a long clip stays shallow. Commas are escaped for the filtergraph.
 */

const n4 = (n: number): string => (Math.round(n * 10000) / 10000).toString();

/** One axis (1: x, 2: y) of the keys as an expression; a constant when it never moves. */
export function frameAxisExpression(keys: ReadonlyArray<FrameKey>, axis: 1 | 2): string {
  if (keys.length === 0) return '0.5';
  const terms: string[] = [];
  for (let i = 0; i < keys.length - 1; i++) {
    const t0 = keys[i][0];
    const t1 = keys[i + 1][0];
    const delta = keys[i + 1][axis] - keys[i][axis];
    if (Math.abs(delta) < 1e-4) continue;
    if (!(t1 > t0)) { terms.push(`${n4(delta)}*gte(t\\,${n4(t0)})`); continue; }
    terms.push(`${n4(delta)}*clip((t-${n4(t0)})/${n4(t1 - t0)}\\,0\\,1)`);
  }
  const first = n4(keys[0][axis]);
  return terms.length ? `clip(${[first, ...terms].join('+')}\\,0\\,1)` : first;
}

/** The crop's x and y offsets for a crop window `cropW` x `cropH` (filtergraph-escaped expressions of iw/ih). */
export function frameCropOffsets(keys: ReadonlyArray<FrameKey>, cropW: string, cropH: string): { x: string; y: string } {
  return { x: `(iw-${cropW})*${frameAxisExpression(keys, 1)}`, y: `(ih-${cropH})*${frameAxisExpression(keys, 2)}` };
}
