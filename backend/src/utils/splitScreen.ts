import type { Talk } from './clipFollow';

/**
 * Two-speaker split screen for vertical clips (Opus Clip's and Riverside's
 * "split" layout for interviews and podcasts): each person in their own
 * half, cut from their OWN camera file, not cropped out of the studio's
 * composite. Following the speaker in a 9:16 crop of the composite shows one
 * person at a time, at the composite's resolution (a quarter of the frame
 * each, scaled up), and loses every reaction; the per-person files are full
 * resolution and both people stay in view. The one talking gets a lime bar
 * along the seam of their half, so the eye knows where to look.
 *
 * Pure: which two people, which on top, the filter graph.
 */

/** A person must hold at least this share of the talk in the cut for a split to be worth it. */
export const SPLIT_MIN_SHARE = 0.2;
/** Highlight stretches shorter than this are merged into the speaker around them. */
const MIN_STRETCH_SEC = 0.6;
/** At most this many highlight stretches per half (the expression stays short). */
const MAX_STRETCHES = 40;
const SEAM_PX = 8;
const BAR_PX = 10;
const LIME = '0xC7F000';

export interface SplitPair { top: string; bottom: string }

/** Talk time per person inside [start, end). */
function talkTime(talks: ReadonlyArray<Talk>, startSec: number, endSec: number): Map<string, number> {
  const out = new Map<string, number>();
  for (const t of talks) {
    const d = Math.min(t.end, endSec) - Math.max(t.start, startSec);
    if (d > 0) out.set(t.person, (out.get(t.person) ?? 0) + d);
  }
  return out;
}

/**
 * The two people of the cut when both really talk in it (each at least
 * SPLIT_MIN_SHARE of the talk), the first to speak on top; else null (one
 * voice: the single-person framing is better).
 */
export function splitPair(talks: ReadonlyArray<Talk>, startSec: number, endSec: number, minShare = SPLIT_MIN_SHARE): SplitPair | null {
  const time = talkTime(talks, startSec, endSec);
  const total = [...time.values()].reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  const two = [...time.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2);
  if (two.length < 2 || two.some(([, t]) => t / total < minShare)) return null;
  const first = talks.find((t) => t.end > startSec && t.start < endSec && two.some(([p]) => p === t.person));
  const top = first?.person ?? two[0][0];
  return { top, bottom: two.find(([p]) => p !== top)?.[0] ?? two[1][0] };
}

/** Who talks when, CLIP seconds, for one person: merged, short gaps closed, capped. */
export function stretchesOf(talks: ReadonlyArray<Talk>, person: string, startSec: number, endSec: number): Array<[number, number]> {
  const mine = talks.filter((t) => t.person === person && t.end > startSec && t.start < endSec)
    .map((t) => [Math.max(0, t.start - startSec), Math.min(endSec, t.end) - startSec] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const s of mine) {
    const last = out[out.length - 1];
    if (last && s[0] - last[1] < MIN_STRETCH_SEC) last[1] = Math.max(last[1], s[1]);
    else out.push([s[0], s[1]]);
  }
  return out.filter(([a, b]) => b - a >= MIN_STRETCH_SEC / 2).slice(0, MAX_STRETCHES);
}

const n3 = (n: number) => (Math.round(n * 1000) / 1000).toString();
/** An ffmpeg enable expression for these stretches, commas escaped for the filter graph; null when there are none. */
export function enableOf(stretches: ReadonlyArray<[number, number]>): string | null {
  if (!stretches.length) return null;
  return stretches.map(([a, b]) => `between(t\\,${n3(a)}\\,${n3(b)})`).join('+');
}

/** One half: fill a W x H/2 box from the person's camera, centred (a webcam frames its person in the middle). */
function half(input: number, w: number, h: number, label: string): string {
  return `[${input}:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1[${label}]`;
}

export interface SplitGraph { graph: string; out: string }

/**
 * The picture of a split clip: input 1 on top, input 2 below, a black seam,
 * the speaker's lime bar, then `after` (captions, cards) on the result.
 * Input 0 is the take's composite, used only for its sound.
 */
export function splitGraph(w: number, h: number, talks: { top: Array<[number, number]>; bottom: Array<[number, number]> }, after: string[] = []): SplitGraph {
  const hh = Math.floor(h / 2 / 2) * 2;
  const parts = [half(1, w, hh, 'top'), half(2, w, h - hh, 'bot'), '[top][bot]vstack=inputs=2'];
  const chain = [`drawbox=x=0:y=${hh - SEAM_PX / 2}:w=${w}:h=${SEAM_PX}:color=black:t=fill`];
  const top = enableOf(talks.top);
  const bottom = enableOf(talks.bottom);
  if (top) chain.push(`drawbox=x=0:y=${hh - SEAM_PX / 2 - BAR_PX}:w=${w}:h=${BAR_PX}:color=${LIME}:t=fill:enable='${top}'`);
  if (bottom) chain.push(`drawbox=x=0:y=${hh + SEAM_PX / 2}:w=${w}:h=${BAR_PX}:color=${LIME}:t=fill:enable='${bottom}'`);
  const graph = `${parts[0]};${parts[1]};${parts[2]},${[...chain, ...after].join(',')}[vout]`;
  return { graph, out: '[vout]' };
}
