// Directed clipping, the pure part: a server clip as a moment, runs grouped
// newest first with their titles, length presets and the form kept in limits,
// and a transcript selection as a clip's edges.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/clips/__checks__/direct.check.mjs
import assert from 'node:assert/strict';
import { clampForm, clock, groupRuns, lengthPresets, runTitle, selectionRange, toMoment } from '../directView.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

const raw = {
  _id: 'c1', recordingId: 'r1', title: 'Pricing talk', startSec: 10, endSec: 40, adjustedEndSec: 42, score: 70, status: 'suggested', reasons: ['strong opening line'],
  direction: { runId: 'run1', prompt: 'pricing', source: 'ai', relevance: 88, lines: [{ text: 'We charge per seat', atSec: 12 }, { bad: 1 }], terms: ['price'], reason: 'Explains the price.' },
};
t('a raw clip becomes a moment with its why', () => {
  const m = toMoment(raw);
  assert.equal(m.id, 'c1');
  assert.equal(m.takeId, 'r1');
  assert.equal(m.endSec, 42);
  assert.deepEqual(m.direction.lines, [{ text: 'We charge per seat', atSec: 12 }]);
  assert.equal(m.direction.reason, 'Explains the price.');
});
t('rows without an id or edges are dropped', () => {
  assert.equal(toMoment({ recordingId: 'r', startSec: 1, endSec: 2 }), null);
  assert.equal(toMoment(null), null);
});
t('an unknown direction source is ignored, the clip kept', () => assert.equal(toMoment({ ...raw, direction: { runId: 'x', source: 'magic' } }).direction, undefined));

t('run titles', () => {
  assert.equal(runTitle('pricing', 'ai', 5), 'For “pricing” (5)');
  assert.equal(runTitle('', 'keyword', 3), 'Clips you asked for (3)');
  assert.equal(runTitle(undefined, 'selection', 1), 'From your transcript selection (1)');
});
t('runs: this visit first, newest first, empty run keeps its note, older runs after', () => {
  const a = toMoment(raw);
  const old = toMoment({ ...raw, _id: 'c2', direction: { runId: 'old', prompt: 'jokes', source: 'keyword', lines: [], terms: [] } });
  const plain = toMoment({ ...raw, _id: 'c3', direction: undefined });
  const groups = groupRuns([old, a, plain], [
    { id: 'empty', mode: 'keyword', prompt: 'llamas', minSec: 15, maxSec: 60, count: 5, note: 'No moments about "llamas" found. Try other words.' },
    { id: 'run1', mode: 'ai', prompt: 'pricing', minSec: 15, maxSec: 60, count: 5 },
  ]);
  assert.deepEqual(groups.map((g) => [g.runId, g.clips.length, g.note ?? '']), [
    ['empty', 0, 'No moments about "llamas" found. Try other words.'], ['run1', 1, ''], ['old', 1, ''],
  ]);
  assert.equal(groups[2].title, 'For “jokes” (1)');
});
t('length presets stay inside the limits', () => {
  const p = lengthPresets({ minSec: 20, maxSec: 75, maxCount: 20 });
  assert.deepEqual(p.map((x) => [x.minSec, x.maxSec]), [[20, 30], [30, 60], [60, 75]]);
});
t('the form is clamped', () => {
  const l = { minSec: 5, maxSec: 180, maxCount: 20 };
  assert.deepEqual(clampForm({ minSec: 2, maxSec: 500, count: 99 }, l), { minSec: 5, maxSec: 180, count: 20 });
  assert.deepEqual(clampForm({ minSec: 90, maxSec: 30, count: 0 }, l), { minSec: 90, maxSec: 91, count: 1 });
  assert.deepEqual(clampForm({ minSec: NaN, maxSec: 60.4, count: 3.6 }, l), { minSec: 5, maxSec: 60, count: 4 });
});
t('clock', () => { assert.equal(clock(65), '1:05'); assert.equal(clock(3725), '1:02:05'); });
t('selection edges and their limits', () => {
  assert.deepEqual(selectionRange([{ start: 4.2, end: 4.6 }, { start: 1.5, end: 2 }, { start: 9, end: 9.4 }]), { startSec: 1.5, endSec: 9.4 });
  assert.match(String(selectionRange([{ start: 1, end: 2 }])), /at least 3 seconds/);
  assert.match(String(selectionRange([{ start: 0, end: 1 }, { start: 700, end: 701 }])), /10 minutes/);
  assert.match(String(selectionRange([])), /Select some words/);
});
console.log(`${passed} passed`);
