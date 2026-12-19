// What a screen reader hears when the studio changes (lib/a11y/studioAnnouncements.ts).
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/a11y/__checks__/studio-announcements.check.mjs
import assert from 'node:assert/strict';
import { studioAnnouncements } from '../studioAnnouncements.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };
const base = { recording: false, paused: false, live: false, platforms: [], people: new Map(), upload: 'none' };
const say = (a, b) => studioAnnouncements({ ...base, ...a }, { ...base, ...b });

t('nothing changed, nothing said', () => assert.deepEqual(say({}, {}), []));
t('recording starts and stops', () => {
  assert.deepEqual(say({}, { recording: true }), ['Recording started']);
  assert.deepEqual(say({ recording: true }, {}), ['Recording stopped']);
});
t('pause and resume only while recording', () => {
  assert.deepEqual(say({ recording: true }, { recording: true, paused: true }), ['Recording paused']);
  assert.deepEqual(say({ recording: true, paused: true }, { recording: true }), ['Recording resumed']);
  assert.deepEqual(say({}, { paused: true }), []);
});
t('on air names the platforms', () => {
  assert.deepEqual(say({}, { live: true, platforms: ['YouTube', 'Twitch'] }), ['On air on YouTube, Twitch']);
  assert.deepEqual(say({}, { live: true }), ['On air']);
  assert.deepEqual(say({ live: true }, {}), ['Off air. The stream has ended']);
});
t('upload: saved and failed once, progress silent', () => {
  assert.deepEqual(say({}, { upload: 'uploading' }), ['Uploading your recording. Keep this tab open']);
  assert.deepEqual(say({ upload: 'uploading' }, { upload: 'uploading' }), []);
  assert.deepEqual(say({ upload: 'uploading' }, { upload: 'saved' }), ['Your recording is saved. Safe to close']);
  assert.deepEqual(say({ upload: 'uploading' }, { upload: 'failed' }), ['Part of your recording did not upload. Keep this tab open']);
});
t('joins and leaves by name, a crowd as a count', () => {
  const sam = new Map([['u1', 'Sam']]);
  assert.deepEqual(say({}, { people: sam }), ['Sam joined']);
  assert.deepEqual(say({ people: sam }, {}), ['Sam left']);
  const five = new Map(['a', 'b', 'c', 'd', 'e'].map((x) => [x, x]));
  assert.deepEqual(say({}, { people: five }), ['5 people joined']);
});
t('several changes keep their order', () => {
  assert.deepEqual(say({}, { recording: true, live: true, people: new Map([['u1', 'Sam']]) }), ['Recording started', 'On air', 'Sam joined']);
});

console.log(`ALL PASS (${passed})`);
