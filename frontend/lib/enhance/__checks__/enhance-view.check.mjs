// Pins how the session page reads the audio enhance answer and the words it shows.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/enhance/__checks__/enhance-view.check.mjs
import assert from 'node:assert/strict';
import { enhancePath, isWorking, parseSummary, resultLine, sizeWords, workingLine } from '../enhanceView.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

const ready = {
  target: 'podcast', lufs: -16, status: 'ready', progress: 1, sizeBytes: 12_400_000,
  measured: { before: { lufs: -16.1, truePeak: -1.4, speakers: [] }, after: { lufs: -16.04, truePeak: -1.02, speakers: [] }, spreadBefore: 13.46, spreadAfter: 0.1 },
};

t('reads a full answer', () => {
  const s = parseSummary({ success: true, canEnhance: true, voices: 2, renditions: [ready, { target: 'video', lufs: -14, status: 'none', progress: 0 }] });
  assert.equal(s?.voices, 2);
  assert.equal(s?.canEnhance, true);
  assert.equal(s?.renditions.length, 2);
  assert.equal(s?.renditions[0].measured?.spreadAfter, 0.1);
});
t('drops what it does not know, never throws', () => {
  assert.equal(parseSummary(null), null);
  assert.equal(parseSummary({ renditions: 'x' }), null);
  const s = parseSummary({ canEnhance: 'yes', renditions: [{ target: 'radio', status: 'ready' }, { target: 'video', status: 'odd' }, { target: 'video', status: 'error', progress: 7 }] });
  assert.equal(s?.canEnhance, false);
  assert.deepEqual(s?.renditions.map((r) => [r.target, r.status, r.progress, r.lufs]), [['video', 'error', 1, -14]]);
});
t('working states', () => {
  assert.equal(isWorking({ status: 'queued' }), true);
  assert.equal(isWorking({ status: 'preparing' }), true);
  assert.equal(isWorking({ status: 'ready' }), false);
  assert.equal(isWorking(undefined), false);
  assert.equal(workingLine({ status: 'queued', progress: 0 }), 'Waiting to start…');
  assert.equal(workingLine({ status: 'preparing', progress: 0.426 }), 'Enhancing… 43%');
});
t('result line names the speaker levels and the loudness', () => {
  assert.equal(resultLine(parseSummary({ renditions: [ready] }).renditions[0], 2), 'Voices now within 0.1 dB of each other (were 13.5 dB apart). -16.0 LUFS, peaks at -1.0 dB.');
});
t('one voice: no speaker comparison', () => {
  assert.equal(resultLine(parseSummary({ renditions: [ready] }).renditions[0], 1), 'Noise and echo reduced. -16.0 LUFS, peaks at -1.0 dB.');
});
t('voices already level, or a hosted result without per-speaker numbers', () => {
  const level = { ...ready, measured: { ...ready.measured, spreadBefore: 0.4 } };
  assert.match(resultLine(parseSummary({ renditions: [level] }).renditions[0], 2), /^Noise and echo reduced, voices kept level\./);
  const hosted = { ...ready, measured: { ...ready.measured, spreadAfter: null } };
  assert.match(resultLine(parseSummary({ renditions: [hosted] }).renditions[0], 2), /^Noise and echo reduced\. -16/);
});
t('sizes and paths', () => {
  assert.equal(sizeWords(12_400_000), '12.4 MB');
  assert.equal(sizeWords(900), '1 KB');
  assert.equal(sizeWords(undefined), '');
  assert.equal(enhancePath('r1', 'video', 'download'), '/api/recordings/r1/enhance-audio/video/download');
});

console.log(`${passed} passed`);
