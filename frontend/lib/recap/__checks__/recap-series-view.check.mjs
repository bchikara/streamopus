// The recap's words (lib/recap/recapView.ts) and the booking form's Repeat choice (lib/series/repeat.ts).
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/recap/__checks__/recap-series-view.check.mjs
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
registerHooks({ resolve(spec, ctx, next) { try { return next(spec, ctx); } catch (e) { if (spec.startsWith('.') && !spec.endsWith('.ts')) return next(`${spec}.ts`, ctx); throw e; } } });
const V = await import('../recapView.ts');
const R = await import('../../series/repeat.ts');

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };
const up = (state, extra = {}) => ({ state, percent: null, secondsLeft: null, offline: false, ...extra });
const person = (name, u) => ({ id: name, name, role: 'guest', recorded: Boolean(u), upload: u });

t('length words', () => {
  assert.equal(V.lengthText(45), '45 s');
  assert.equal(V.lengthText(12 * 60), '12 min');
  assert.equal(V.lengthText(64 * 60), '1 h 4 min');
  assert.equal(V.lengthText(120 * 60), '2 h');
});
t('upload lines', () => {
  assert.equal(V.uploadLine(up('uploading', { percent: 42, secondsLeft: 150 })), 'Uploading 42%, about 3 min left');
  assert.equal(V.uploadLine(up('uploading', { offline: true })), 'Waiting for their connection. Nothing is lost.');
  assert.equal(V.uploadLine(up('saved')), 'Saved');
  assert.equal(V.uploadLine(null), 'Not recorded');
});
t('safety headline', () => {
  assert.equal(V.safetyLine([person('Sam', up('saved')), person('Vee', up('saved'))]).tone, 'safe');
  assert.match(V.safetyLine([person('Sam', up('uploading', { percent: 10 })), person('Vee', up('saved'))]).text, /Still uploading from Sam/);
  assert.equal(V.safetyLine([person('Sam', up('failed'))]).tone, 'failed');
  assert.match(V.safetyLine([person('Sam', up('finishing')), person('Vee', up('saved'))]).text, /Everything is uploaded/);
  assert.equal(V.safetyLine([person('Pat', null)]).tone, 'none');
});
t('clip steps and lines', () => {
  assert.equal(V.clipStep('waiting-upload'), 0);
  assert.equal(V.clipStep('transcribing'), 1);
  assert.equal(V.clipStep('finding'), 2);
  assert.equal(V.clipStep('ready'), 3);
  assert.equal(V.clipsLine({ state: 'ready', count: 4, progress: 100 }), '4 clips are ready to review.');
  assert.match(V.clipsLine({ state: 'transcribing', count: 0, progress: 40 }), /\(40%\)/);
});
t('repeat words for the day picked', () => {
  assert.equal(R.repeatWords('weekly', '2026-12-08'), 'Weekly on Tuesday');
  assert.equal(R.repeatWords('biweekly', '2026-12-08'), 'Every 2 weeks on Tuesday');
  assert.equal(R.repeatWords('monthly', '2026-12-08'), 'Monthly on the second Tuesday');
  assert.equal(R.repeatWords('monthly', '2026-12-29'), 'Monthly on the last Tuesday');
  assert.equal(R.repeatOptions('2026-12-08').length, 4);
});
t('repeat request', () => {
  assert.deepEqual(R.repeatBody('weekly', { kind: 'count', count: 10 }, '2026-12-08'), { ok: true, repeat: { freq: 'weekly', count: 10 } });
  assert.equal(R.repeatBody('weekly', { kind: 'count', count: 1 }, '2026-12-08').ok, false);
  assert.equal(R.repeatBody('weekly', { kind: 'until', until: '2026-12-08' }, '2026-12-08').ok, false);
  assert.deepEqual(R.repeatBody('monthly', { kind: 'until', until: '2027-06-01' }, '2026-12-08'), { ok: true, repeat: { freq: 'monthly', until: '2027-06-01' } });
  assert.equal(R.seriesWords({ freq: 'weekly', startDate: '2026-12-08', count: 10 }), 'Weekly on Tuesday, 10 times');
});

console.log(`recap-series-view: ${passed} passed`);
