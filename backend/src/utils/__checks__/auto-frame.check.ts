// Standalone check for Auto-frame faces (utils/autoFrame.ts, services/clipAutoFrame/).
//
//   run (from backend/):  npx tsx src/utils/__checks__/auto-frame.check.ts
//
// Asserts: the spring settles with no overshoot; small head moves inside the still zone never pan;
// a short lean out of it never pans (dwell); a real move glides once to the new place and stops there;
// a new speaker is re-centred quickly (faster than the calm follow); two people who both talk lately
// are framed together in 1:1 but not in 9:16; no face means no keys (fixed crop or Follow stays);
// the reduced keys stay within tolerance of the path; a clip's keys are in clip time; the ffmpeg
// expression gives the same positions as frameAt; the crop filter uses it on both axes and is
// unchanged without it; the render-is-current rule for Auto-frame; and the skin fallback's maths.

import {
  FRAME_RULES, autoFrameKeys, cameraPath, clipFrameKeys, frameAt, frameWindow, positionFor, simplifyKeys, springStep,
  type FrameKey, type Speakers,
} from '../autoFrame';
import type { SubjectSample } from '../keepInFrame';
import { frameAxisExpression } from '../../services/clipAutoFrame/filter';
import { isSkin, regions, skinSample } from '../../services/clipAutoFrame/skinBlobs';
import { buildCropFilter } from '../../services/clipRenderService';
import { effectiveClip } from '../../services/clipAdjustService';
import { renderMatches } from '../../services/clipFormatService';

let pass = 0;
let fail = 0;
function check(cond: boolean, name: string, detail?: unknown): void {
  if (cond) pass++;
  else { fail++; process.stdout.write(`  FAIL ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}\n`); }
}

const FPS = 4;
const W916 = frameWindow(1920, 1080, 9, 16);
const W11 = frameWindow(1920, 1080, 1, 1);
type Face = [number, number, number, number];
/** Samples at FPS for `sec` seconds, faces from `at(t)`. */
const samplesOf = (sec: number, at: (t: number) => Face[]): SubjectSample[] =>
  Array.from({ length: Math.round(sec * FPS) + 1 }, (_, i) => ({ t: i / FPS, faces: at(i / FPS) }));
const face = (x: number, y = 0.4, w = 0.08): Face => [x, y, w, w * 1.6];
const xs = (keys: FrameKey[], from: number, to: number): number[] => {
  const out: number[] = [];
  for (let t = from; t <= to + 1e-9; t += 0.05) out.push((frameAt(keys, t) as { x: number }).x);
  return out;
};

// 1. the spring
{
  let x = 0, v = 0, peak = 0;
  for (let i = 0; i < 60; i++) { [x, v] = springStep(x, v, 1, FRAME_RULES.omega, 0.1); peak = Math.max(peak, x); }
  check(Math.abs(x - 1) < 0.01, 'spring settles on the goal', x);
  check(peak <= 1 + 1e-9, 'critically damped: never overshoots', peak);
}

// 2. still zone: small head moves (+-0.02 of the picture) never pan
{
  const keys = autoFrameKeys(samplesOf(10, (t) => [face(0.5 + 0.02 * Math.sin(t * 3))]), W916);
  const path = xs(keys, 0, 10);
  check(Math.max(...path) - Math.min(...path) < 0.005, 'small head moves do not pan', { min: Math.min(...path), max: Math.max(...path) });
  check(keys.length <= 3, 'a still frame needs only a couple of keys', keys.length);
}

// 3. dwell: a short lean out of the zone (0.25 s) does not pan
{
  const keys = autoFrameKeys(samplesOf(8, (t) => [face(t >= 3 && t < 3.25 ? 0.62 : 0.5)]), W916);
  const path = xs(keys, 0, 8);
  check(Math.max(...path) - Math.min(...path) < 0.005, 'a short lean does not pan', path.slice(55, 75));
}

// 4. a real move glides once and stops there, no overshoot
{
  const keys = autoFrameKeys(samplesOf(12, (t) => [face(t < 4 ? 0.3 : 0.7)]), W916);
  const start = positionFor(0.3, W916.w);
  const end = positionFor(0.7, W916.w);
  const path = xs(keys, 0, 12);
  check(Math.abs(path[0] - start) < 0.01, 'starts on the face', { first: path[0], start });
  check(Math.abs(path[path.length - 1] - end) < 0.01, 'ends on the face', { last: path[path.length - 1], end });
  check(Math.max(...path) <= end + 0.005, 'no overshoot past the face', Math.max(...path));
  check(path.every((p, i) => i === 0 || p >= path[i - 1] - 1e-6), 'one glide, never back and forth');
  check(Math.abs((frameAt(keys, 3.9) as { x: number }).x - start) < 0.005, 'holds still before the move');
}

// 5. a new speaker is re-centred quickly; without speakers it is the calm follow
{
  const two = (): Face[] => [face(0.25), face(0.75)];
  const sp: Speakers = { seats: [{ id: 'a', x: 0.25 }, { id: 'b', x: 0.75 }], talks: [{ person: 'a', start: 0, end: 5 }, { person: 'b', start: 5, end: 10 }] };
  const keys = autoFrameKeys(samplesOf(10, two), W916, sp);
  const a = positionFor(0.25, W916.w);
  const b = positionFor(0.75, W916.w);
  const at = (k: FrameKey[], t: number) => (frameAt(k, t) as { x: number }).x;
  check(Math.abs(at(keys, 4.5) - a) < 0.01, 'frames the first speaker', at(keys, 4.5));
  check(Math.abs(at(keys, 5.7) - b) < 0.02, 're-centred on the new speaker within 0.7 s', { at: at(keys, 5.7), b });
  check(Math.abs(at(keys, 9) - b) < 0.005, 'holds the new speaker', at(keys, 9));
  const calm = autoFrameKeys(samplesOf(10, (t) => [face(t < 5 ? 0.25 : 0.75)]), W916);
  check(at(calm, 5.7) < a + 0.6 * (b - a), 'the calm follow is slower than a speaker change (dwell, softer spring)', at(calm, 5.7));
  check(Math.abs(at(calm, 9.5) - b) < 0.01, 'the calm follow still gets there', at(calm, 9.5));
  const path = cameraPath([0, 1], [{ x: 0.2, y: 0.5, who: null }, { x: 0.2, y: 0.5, who: null }], W916);
  check(path.length === FRAME_RULES.rate + 1, 'the path is stepped at the path rate', path.length);
}

// 6. two people who both talked lately: together in 1:1, the speaker alone in 9:16
{
  const two = (): Face[] => [face(0.36), face(0.62)];
  const sp: Speakers = { seats: [{ id: 'a', x: 0.36 }, { id: 'b', x: 0.62 }], talks: [{ person: 'a', start: 0, end: 4 }, { person: 'b', start: 4.2, end: 9 }] };
  const square = autoFrameKeys(samplesOf(9, two), W11, sp);
  const mid = positionFor(0.49, W11.w);
  check(Math.abs((frameAt(square, 5.5) as { x: number }).x - mid) < 0.02, '1:1 frames both talkers', { got: frameAt(square, 5.5), mid });
  const solo = autoFrameKeys(samplesOf(9, two), W916, sp);
  check(Math.abs((frameAt(solo, 8.5) as { x: number }).x - positionFor(0.62, W916.w)) < 0.02, '9:16 frames the speaker alone', frameAt(solo, 8.5));
  const late = autoFrameKeys(samplesOf(14, two), W11, { ...sp, talks: [{ person: 'a', start: 0, end: 2 }, { person: 'b', start: 6, end: 14 }] });
  check(Math.abs((frameAt(late, 13) as { x: number }).x - positionFor(0.62, W11.w)) < 0.02, 'a talker from long ago is not kept in frame', frameAt(late, 13));
}

// 7. no face: no keys (the fixed crop or Follow the speaker stays)
check(autoFrameKeys(samplesOf(5, () => []), W916).length === 0, 'nobody seen, no keys');
check(autoFrameKeys(samplesOf(5, () => [face(0.3)]), { w: 1, h: 1 }).length === 0, 'no slack on either axis, no keys');

// 8. key reduction stays within tolerance
{
  const path: FrameKey[] = Array.from({ length: 101 }, (_, i) => [i / 10, 0.2 + 0.006 * i, 0.5 + 0.1 * Math.sin(i / 10)]);
  const keys = simplifyKeys(path, 0.004);
  const worst = Math.max(...path.map((p) => { const f = frameAt(keys, p[0]) as { x: number; y: number }; return Math.max(Math.abs(f.x - p[1]), Math.abs(f.y - p[2])); }));
  check(worst <= 0.004 + 1e-9, 'reduced keys within tolerance', worst);
  check(keys.length < path.length / 3, 'far fewer keys than path steps', keys.length);
  check(simplifyKeys([[0, 0.1, 0.5], [1, 0.2, 0.5], [2, 0.3, 0.5]], 0.001).length === 2, 'a straight line is two keys');
}

// 9. clip time
{
  const keys: FrameKey[] = [[10, 0.2, 0.5], [12, 0.6, 0.5], [20, 0.6, 0.4]];
  const c = clipFrameKeys(keys, 11, 15);
  check(c[0][0] === 0 && Math.abs(c[0][1] - 0.4) < 1e-6, 'starts at clip 0 on the path', c[0]);
  check(c[1][0] === 1 && c[1][1] === 0.6, 'keys inside shifted to clip time', c[1]);
  check(c[c.length - 1][0] === 4, 'ends at the clip length', c[c.length - 1]);
  check(clipFrameKeys([[0, 0.3, 0.5]], 2, 6).length === 2, 'a still framing is kept (an off-centre face stays framed)');
}

// 10. the ffmpeg expression is the same path
{
  const keys: FrameKey[] = [[0, 0.2, 0.5], [1.5, 0.2, 0.5], [2.1, 0.8, 0.35], [2.1, 0.7, 0.35], [6, 0.71, 0.6]];
  const evalExpr = (axis: 1 | 2, t: number): number => {
    const js = frameAxisExpression(keys, axis).replace(/\\,/g, ',');
    const fn = new Function('t', 'clip', 'gte', `return ${js};`) as (t: number, c: (v: number, a: number, b: number) => number, g: (a: number, b: number) => number) => number;
    return fn(t, (v, a, b) => Math.min(b, Math.max(a, v)), (a, b) => (a >= b ? 1 : 0));
  };
  let worst = 0;
  for (let t = 0; t <= 7; t += 0.03) {
    if (Math.abs(t - 2.1) < 0.02) continue;
    const f = frameAt(keys, t) as { x: number; y: number };
    worst = Math.max(worst, Math.abs(evalExpr(1, t) - f.x), Math.abs(evalExpr(2, t) - f.y));
  }
  check(worst < 1e-3, 'expression matches frameAt on both axes', worst);
  check(!/[^\\],/.test(frameAxisExpression(keys, 1)), 'every comma escaped for the filtergraph');
  check(frameAxisExpression([[0, 0.25, 0.5], [3, 0.25, 0.5]], 1) === '0.25', 'a still axis is a constant');
  const filter = buildCropFilter(0.5, '9:16', [], keys);
  check(filter.includes('(iw-min(iw\\,ih*1080/1920))*clip(0.2+') && filter.includes('(ih-min(ih\\,iw*1920/1080))*clip(0.5+'), 'crop filter moves on both axes', filter.slice(0, 200));
  check(buildCropFilter(0.3, '9:16') === buildCropFilter(0.3, '9:16', [], []), 'no frame keys: the crop is unchanged');
  check(buildCropFilter(0.3, '9:16').includes('(iw-min(iw\\,ih*1080/1920))*0.3000:(ih-min(ih\\,iw*1920/1080))/2'), 'the fixed crop is still the old one');
}

// 11. current-file rule
{
  const base = { startSec: 0, endSec: 10, cropBias: 0.5, aspect: '9:16', captions: 'off' as const };
  const on = effectiveClip({ startSec: 0, endSec: 10, autoFrame: true });
  const off = effectiveClip({ startSec: 0, endSec: 10 });
  check(off.autoFrame === false && on.autoFrame === true, 'off by default, on when chosen');
  check(renderMatches({ ...base }, off), 'an old file matches a clip with Auto-frame off');
  check(!renderMatches({ ...base }, on), 'turning it on makes the file out of date');
  check(renderMatches({ ...base, autoFrame: true }, on), 'a file made with it matches');
  check(renderMatches({ ...base, aspect: '16:9' }, on), 'a wide file never auto-frames, so it stays current');
}

// 12. the skin fallback
{
  check(isSkin(224, 172, 140) && isSkin(141, 85, 36) && isSkin(255, 205, 170), 'skin tones pass (light to dark)');
  check(!isSkin(40, 90, 200) && !isSkin(20, 20, 20) && !isSkin(90, 200, 90) && !isSkin(240, 240, 240), 'blue, black, green and white do not');
  const w = 40, h = 24;
  const mask = new Uint8Array(w * h);
  for (let y = 6; y < 16; y++) for (let x = 28; x < 34; x++) mask[y * w + x] = 1;
  mask[0] = 1;
  const found = regions(mask, w, h);
  check(found.length === 1 && Math.abs(found[0][0] - 31 / 40) < 1e-3 && Math.abs(found[0][1] - 11 / 24) < 1e-3, 'one head-sized region found, specks dropped', found);
  const frame = (bx: number): Uint8Array => { const f = new Uint8Array(w * h * 3); for (let y = 6; y < 16; y++) for (let x = bx; x < bx + 6; x++) f.set([224, 172, 140], (y * w + x) * 3); return f; };
  const a = skinSample(frame(4), w, h, 0, null);
  const b = skinSample(frame(28), w, h, 0.25, a.luma);
  check(a.sample.faces.length === 1 && a.sample.motion === undefined, 'first frame: a face, no motion yet', a.sample);
  check(b.sample.faces[0][0] > 0.7 && Array.isArray(b.sample.motion), 'next frame: the face moved and motion is seen', b.sample);
}

process.stdout.write(`${fail === 0 ? 'ALL PASS' : 'FAILURES'} — ${pass} passed, ${fail} failed\n`);
process.exit(fail === 0 ? 0 : 1);
