// Clip suggestion quality on the fixture corpus (tracker viral-detect-transcript, clip-score-learns).
//
//   run (from backend/):  npx tsx src/services/__checks__/clip-quality.check.ts
//
// Four takes written like real speech-to-text (fixtures/aiQualityTakes.ts): a
// solo opinion piece, a two-person interview, an explainer with no hooks, and
// an anecdote told twice. For the automatic suggestions it measures and holds:
// - near-duplicates (same moment by overlap or by wording): none;
// - boundary errors (starting or ending inside a sentence): none;
// - a hook in the first 3 seconds: every clip, on takes that have enough
//   hooked moments (an explainer falls back to its best unhooked ones);
// - the score spread: a real range inside each take and across the corpus,
//   not a block of 80-99.
// Before/after, measured on 2026-12-10 against heuristic-v1 (fixed 20/30/45/60 s
// windows, overlap-only suppression, additive score) on the same corpus:
//   near-duplicates 78.4% -> 0% of suggestions; boundary errors 97.3% -> 0%;
//   hook in the first 3 s 18.9% -> 100% on the two hooked takes (56% over the
//   corpus: the explainer has no hooked moment and falls back); score spread
//   inside a take (sd) 0.9-3.3 -> 3.6-14.0, corpus range 30-68 -> 14-86 with
//   19% in 80-99. Fewer suggestions (37 -> 16): the fixture repeats itself,
//   and the repeats are now recognised as the same moment.

import assert from 'node:assert/strict';
import { detectClips, DETECTOR_VERSION } from '../clipDetectionService';
import { clipTakes } from './fixtures/aiQualityTakes';
import { clipMetrics, spread } from './fixtures/clipMetrics';
import { calibrate, CALIBRATION } from '../../utils/clipScoreModel';
import { openingHook, sameMoment, sentenceSpans, textSimilarity } from '../clipWindows';

let passed = 0;
let failed = 0;
function check(name: string, fn: () => void): void {
  try { fn(); passed++; } catch (e) { failed++; process.stderr.write(`FAIL ${name}\n${(e as Error).message}\n`); }
}

const rows = clipTakes().map((t) => {
  const clips = detectClips(t.words, t.duration, 10);
  return { t, clips, m: clipMetrics(t.words, clips) };
});

for (const { t, m } of rows) {
  const s = spread(m.scores);
  process.stdout.write(`${DETECTOR_VERSION} ${t.name.padEnd(13)} clips=${m.clips} dup=${m.duplicateRate.toFixed(2)} boundary=${m.boundaryErrors.toFixed(2)} hook3s=${m.hookRate.toFixed(2)} scores=${m.scores.join(',')} sd=${s.sd.toFixed(1)}\n`);
}
const all = rows.flatMap((r) => r.m.scores);
const total = spread(all);
process.stdout.write(`corpus: ${all.length} clips, sd=${total.sd.toFixed(1)}, range ${total.min}-${total.max}, in 80-99: ${(total.share80to99 * 100).toFixed(0)}%\n`);

check('every take gets suggestions', () => { for (const r of rows) assert.ok(r.clips.length >= 3, `${r.t.name}: ${r.clips.length}`); });
check('no near-duplicate suggestions', () => { for (const r of rows) assert.equal(r.m.duplicateRate, 0, r.t.name); });
check('no clip starts or ends inside a sentence', () => { for (const r of rows) assert.equal(r.m.boundaryErrors, 0, r.t.name); });
check('a hook in the first 3 seconds on takes that have them', () => {
  for (const r of rows.filter((x) => x.t.name === 'solo-opinion' || x.t.name === 'interview')) assert.equal(r.m.hookRate, 1, r.t.name);
});
check('the story told twice is suggested once', () => {
  const story = rows.find((r) => r.t.name === 'story-twice')!;
  const told = story.clips.filter((c) => /first time we shipped on a Friday/.test(c.transcript));
  assert.ok(told.length <= 1, `${told.length} copies`);
});
check('scores spread inside a take and across the corpus', () => {
  for (const r of rows.filter((x) => x.t.name !== 'explainer')) assert.ok(spread(r.m.scores).max - spread(r.m.scores).min >= 15, r.t.name);
  assert.ok(total.sd >= 15, `sd ${total.sd}`);
  assert.ok(total.share80to99 <= 0.3, `${total.share80to99} in 80-99`);
});
check('hook-rich talk outscores the explainer', () => {
  const best = (n: string) => Math.max(...rows.find((r) => r.t.name === n)!.m.scores);
  assert.ok(best('solo-opinion') > best('explainer') + 30 && best('interview') > best('explainer') + 30);
});
check('every clip carries why chips; the interview names its back-and-forth', () => {
  for (const r of rows) for (const c of r.clips) assert.ok(Array.isArray(c.why));
  const interview = rows.find((r) => r.t.name === 'interview')!;
  assert.ok(interview.clips.some((c) => c.why.includes('back-and-forth')), JSON.stringify(interview.clips.map((c) => c.why)));
});
check('calibration is monotonic and spans 0-100', () => {
  for (let i = 1; i < CALIBRATION.length; i++) assert.ok(CALIBRATION[i][0] > CALIBRATION[i - 1][0] && CALIBRATION[i][1] >= CALIBRATION[i - 1][1]);
  assert.equal(calibrate(0), 0); assert.equal(calibrate(1), 100); assert.ok(calibrate(0.55) === 50);
});
check('opening hooks: phrases, questions, bold claims, numbers; filler is not one', () => {
  assert.equal(openingHook('Here is why most advice fails'), 1);
  assert.ok(openingHook('How did you survive that?') >= 0.9);
  assert.ok(openingHook('Nobody warns you about this') >= 0.8);
  assert.ok(openingHook('We cut meetings by 50 percent') >= 0.6);
  assert.equal(openingHook('so anyway we were just going through'), 0);
});
check('windows are whole sentences, filler trimmed at the start', () => {
  const t = clipTakes()[0];
  const spans = sentenceSpans(t.words, 12, 60);
  assert.ok(spans.length > 20);
  for (const s of spans) assert.ok(!/^(um|uh|so|and|yeah)[,.]?$/i.test(t.words[s.from].text), t.words[s.from].text);
});
check('same moment by wording even when far apart', () => {
  const a = { startSec: 10, endSec: 30, transcript: 'we lost forty thousand dollars in sales that weekend and nobody slept' };
  const b = { startSec: 200, endSec: 220, transcript: 'We lost about forty thousand dollars in sales that weekend, nobody slept.' };
  assert.ok(textSimilarity(a.transcript, b.transcript) > 0.5 && sameMoment(a, b));
});
check('deterministic', () => {
  const t = clipTakes()[1];
  assert.deepEqual(detectClips(t.words, t.duration, 10).map((c) => [c.startSec, c.score]), rows[1].clips.map((c) => [c.startSec, c.score]));
});

process.stdout.write(`clip-quality: ${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
