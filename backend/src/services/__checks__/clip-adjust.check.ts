// Standalone check for the clip adjust rules (review sheet: nudge start/end, crop position).
//
//   run:  npx tsx src/services/__checks__/clip-adjust.check.ts
//
// Covers the pure logic the render depends on: which range a clip really uses,
// what the server refuses, word snapping, and that the crop window drawn over
// the preview is the window ffmpeg cuts (the filter string is evaluated with
// the same numbers and compared).

import {
  CLIP_MAX_SEC, CLIP_MIN_SEC, canMoveCrop, cropWindow, effectiveClip, snapToWord,
  textBetween, validateCropBias, validateRange, wordsBetween,
} from '../clipAdjustService';
import { buildCropFilter } from '../clipRenderService';

let failures = 0;
const ok = (name: string, cond: boolean, detail = ''): void => {
  if (cond) console.log(`  PASS ${name}`);
  else { failures++; console.log(`  FAIL ${name}${detail ? ` (${detail})` : ''}`); }
};
const near = (a: number, b: number, eps = 0.01): boolean => Math.abs(a - b) < eps;

console.log('\n1. effectiveClip');
{
  const base = { startSec: 10, endSec: 30 };
  const plain = effectiveClip(base);
  ok('suggestion when nothing is adjusted', plain.startSec === 10 && plain.endSec === 30 && !plain.adjusted);
  ok('crop defaults to the centre', plain.cropBias === 0.5);
  const moved = effectiveClip({ ...base, adjustedStartSec: 8.5, adjustedEndSec: 31.2, cropBias: 0.2 });
  ok('adjusted values win', moved.startSec === 8.5 && moved.endSec === 31.2 && moved.adjusted);
  ok('saved crop is used', moved.cropBias === 0.2);
  ok('crop of 0 is kept, not treated as missing', effectiveClip({ ...base, cropBias: 0 }).cropBias === 0);
  ok('null fields fall back', effectiveClip({ ...base, adjustedStartSec: null, adjustedEndSec: null, cropBias: null }).startSec === 10);
  ok('only the start adjusted', effectiveClip({ ...base, adjustedStartSec: 12 }).endSec === 30);
}

console.log('\n2. validateRange');
{
  const good = validateRange(5, 25, 100);
  ok('accepts a range inside the take', good.ok && good.startSec === 5 && good.endSec === 25);
  ok('rounds to milliseconds', (() => { const r = validateRange(1.23456, 9.87654, 100); return r.ok && r.startSec === 1.235 && r.endSec === 9.877; })());
  ok('refuses a negative start', !validateRange(-0.1, 10, 100).ok);
  ok('refuses end before start', !validateRange(20, 10, 100).ok);
  ok('refuses too short', !validateRange(10, 10 + CLIP_MIN_SEC - 0.5, 100).ok);
  ok('accepts exactly the minimum', validateRange(10, 10 + CLIP_MIN_SEC, 100).ok);
  ok('refuses too long', !validateRange(0, CLIP_MAX_SEC + 1, 1000).ok);
  ok('accepts exactly the maximum', validateRange(0, CLIP_MAX_SEC, 1000).ok);
  ok('refuses an end past the take', !validateRange(90, 101, 100).ok);
  const edge = validateRange(90, 100.2, 100);
  ok('an end a few frames past the take is pulled to the take end', edge.ok && edge.endSec === 100);
  ok('unknown take length checks only the limits', validateRange(500, 520, 0).ok);
  ok('refuses strings', !validateRange('5', 25, 100).ok);
  ok('refuses NaN', !validateRange(Number.NaN, 25, 100).ok);
  ok('refuses a missing end', !validateRange(5, undefined, 100).ok);
}

console.log('\n3. validateCropBias');
{
  ok('accepts 0, 0.5 and 1', validateCropBias(0).ok && validateCropBias(0.5).ok && validateCropBias(1).ok);
  ok('refuses below 0 and above 1', !validateCropBias(-0.01).ok && !validateCropBias(1.01).ok);
  ok('refuses a string and NaN', !validateCropBias('0.5').ok && !validateCropBias(Number.NaN).ok);
}

console.log('\n4. word snapping');
{
  const words = [
    { start: 1.0, end: 1.4, text: 'So' }, { start: 1.5, end: 2.0, text: 'here' },
    { start: 2.1, end: 2.6, text: 'is' }, { start: 2.7, end: 3.3, text: 'why.' },
    { start: 6.0, end: 6.5, text: 'Next' },
  ];
  ok('start snaps to the nearest word start', snapToWord(words, 1.62, 'start') === 1.5);
  ok('end snaps to the nearest word end', snapToWord(words, 3.2, 'end') === 3.3);
  ok('start and end use different edges', snapToWord(words, 2.05, 'start') === 2.1 && snapToWord(words, 2.05, 'end') === 2.0);
  ok('left alone in a silence', snapToWord(words, 4.6, 'start') === 4.6);
  ok('no words: unchanged', snapToWord([], 3, 'end') === 3);
  ok('wordsBetween keeps words overlapping the range', wordsBetween(words, 1.9, 2.8).map((w) => w.text).join(' ') === 'here is why.');
  ok('textBetween reads the words that start inside', textBetween(words, 1.5, 3.3) === 'here is why.');
}

console.log('\n5. crop window matches the ffmpeg filter');
{
  // Evaluate the first crop= of the real filter with concrete numbers.
  const fromFilter = (iw: number, ih: number, bias: number) => {
    const first = buildCropFilter(bias).split(',scale=')[0].replace(/\\,/g, ',').replace('crop=', '');
    const [w, h, x, y] = first.split(':').map((expr) =>
      Function('iw', 'ih', 'min', `return ${expr};`)(iw, ih, Math.min) as number);
    return { x, y, w, h };
  };
  for (const [iw, ih] of [[1920, 1080], [1280, 720], [640, 1280], [1080, 1080], [608, 1080]] as const) {
    for (const bias of [0, 0.25, 0.5, 1]) {
      const a = cropWindow(iw, ih, bias);
      const b = fromFilter(iw, ih, bias);
      ok(`${iw}x${ih} bias ${bias}`, near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h), `${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
    }
  }
  const left = cropWindow(1920, 1080, 0);
  const right = cropWindow(1920, 1080, 1);
  ok('1920x1080: window is 607.5 wide, full height', near(left.w, 607.5) && left.h === 1080);
  ok('left is flush left, right is flush right', left.x === 0 && near(right.x + right.w, 1920));
  ok('centre is centred', near(cropWindow(1920, 1080, 0.5).x, 656.25));
  ok('out-of-range position is clamped', cropWindow(1920, 1080, 4).x === right.x);
  ok('a landscape source can move the crop', canMoveCrop(1920, 1080));
  ok('a 9:16 or narrower source cannot', !canMoveCrop(1080, 1920) && !canMoveCrop(640, 1280));
  ok('unknown size cannot', !canMoveCrop(0, 0));
}

console.log(`\n${failures ? `${failures} FAILED` : 'ALL PASS'}`);
process.exit(failures ? 1 : 0);
