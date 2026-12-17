// Pins the words and small rules of Export for LMS (lib/lms/view.ts).
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/lms/__checks__/lms-view.check.mjs
import assert from 'node:assert/strict';
import { extrasLine, isWorking, linkLine, makeBlock, modeHint, readPercent, settingsLine, sizeText, statusLine } from '../view.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { process.stderr.write(`FAIL ${name}\n`); throw e; } };

const base = { id: 'p', title: 'T', version: 'scorm12', mode: 'embedded', passPercent: 90, quiz: false, quizQuestions: 0, status: 'ready', createdAt: '2026-12-01T00:00:00Z' };
const opts = {
  title: 'T', sizeBytes: 120e6, durationSec: 60, chapters: 2, captions: true, quizQuestions: 0,
  plan: { ok: true }, blocked: null, embedded: { ok: true, warning: null }, streamed: { ok: true },
  defaults: { version: 'scorm12', mode: 'embedded', passPercent: 90, streamDays: 365 }, streamDays: [30, 90, 365],
};
const choice = { version: 'scorm12', mode: 'embedded', passPercent: 90, streamDays: 365, quiz: false };

t('settings line', () => {
  assert.equal(settingsLine(base), 'SCORM 1.2 · Video inside · completes at 90%');
  assert.equal(settingsLine({ ...base, version: 'scorm2004', mode: 'streamed', quiz: true, quizQuestions: 3 }), 'SCORM 2004 · Streams from Cue · completes at 90% · quiz of 3');
  assert.equal(settingsLine({ ...base, quiz: true, quizQuestions: 0 }), 'SCORM 1.2 · Video inside · completes at 90%');
});

t('status words for every state', () => {
  assert.equal(statusLine({ ...base, status: 'queued' }), 'Waiting to start');
  assert.equal(statusLine({ ...base, status: 'building' }), 'Making the package');
  assert.equal(statusLine({ ...base, status: 'failed', error: 'The video is gone.' }), 'The video is gone.');
  assert.match(statusLine({ ...base, status: 'expired' }), /deleted after 7 days/);
  assert.match(statusLine({ ...base, sizeBytes: 130e6, zipExpiresAt: '2026-12-08T00:00:00Z' }), /^130 MB · download until /);
  assert.ok(isWorking({ ...base, status: 'queued' }) && isWorking({ ...base, status: 'building' }) && !isWorking(base));
});

t('streamed link line: active, stopped, ended, none for embedded', () => {
  const now = Date.parse('2026-12-17T00:00:00Z');
  const s = { ...base, mode: 'streamed', stream: { until: '2027-12-17T00:00:00Z', revoked: false, active: true } };
  assert.match(linkLine(s, now), /^Plays from Cue until /);
  assert.match(linkLine({ ...s, stream: { ...s.stream, revoked: true } }, now), /^Link stopped/);
  assert.match(linkLine({ ...s, stream: { until: '2026-12-01T00:00:00Z', revoked: false, active: false } }, now), /^Link ended/);
  assert.equal(linkLine(base, now), '');
  assert.equal(linkLine({ ...s, status: 'building' }, now), '');
});

t('percent typed', () => {
  assert.equal(readPercent('90'), 90);
  assert.equal(readPercent(' 100 '), 100);
  for (const bad of ['9', '101', '90.5', '', 'abc', '-5']) assert.equal(readPercent(bad), null, bad);
});

t('sizes and hints', () => {
  assert.equal(sizeText(0), '');
  assert.equal(sizeText(950e3), '950 KB');
  assert.equal(sizeText(1.4e9), '1.4 GB');
  assert.match(modeHint('embedded', opts), /about 120 MB/);
  assert.match(modeHint('streamed', opts), /copy the link/);
});

t('the Make button says why it cannot', () => {
  assert.equal(makeBlock(opts, choice), null);
  assert.equal(makeBlock({ ...opts, plan: { ok: false, why: 'Business only.' } }, choice), 'Business only.');
  assert.equal(makeBlock({ ...opts, blocked: 'Needs approval.' }, choice), 'Needs approval.');
  assert.equal(makeBlock({ ...opts, streamed: { ok: false, why: 'Private.' } }, { ...choice, mode: 'streamed' }), 'Private.');
  assert.equal(makeBlock({ ...opts, streamed: { ok: false, why: 'Private.' } }, choice), null);
});

t('extras line', () => {
  assert.equal(extrasLine({ captions: true, chapters: 3 }), 'The captions and 3 chapters as a menu go in with the video.');
  assert.equal(extrasLine({ captions: false, chapters: 1 }), 'The 1 chapter as a menu go in with the video.');
  assert.equal(extrasLine({ captions: false, chapters: 0 }), 'This video has no captions or chapters to add.');
});

process.stdout.write(`${passed} passed\n`);
