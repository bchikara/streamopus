// Pins how Library > Avatar reads the AI avatar answers and the words it shows.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/avatars/__checks__/avatar-view.check.mjs
import assert from 'node:assert/strict';
import { avatarLine, estimateMinutes, isWorking, newRequestKey, parseAvatars, scriptLine, videoLine, videoOf } from '../avatarView.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

t('reads the avatars answer, dropping bad rows and non-https previews', () => {
  const s = parseAvatars({
    success: true, available: true, provider: 'Tavus', ownVoices: true, consent: { version: 'v1', text: 'I am the person' },
    own: [{ id: 'a1', kind: 'own', name: 'Me', status: 'ready', consent: { signedName: 'Sam Lee', agreedAt: '2026-12-01', version: 'v1' } }, { id: 'x', kind: 'own' }],
    stock: [{ id: 's1', kind: 'stock', name: 'Anna', status: 'ready', previewImageUrl: 'http://insecure.test/a.jpg' }],
    plan: { name: 'Pro', minutes: 20, used: 3.5, enforced: true },
  });
  assert.equal(s.own.length, 1);
  assert.equal(s.stock[0].previewImageUrl, undefined);
  assert.equal(s.plan.minutes, 20);
  assert.equal(s.consent.version, 'v1');
});

t('not set up reads as unavailable, not an error', () => {
  const s = parseAvatars({ success: true, available: false, provider: null, consent: null, own: [], stock: [], ownVoices: false });
  assert.equal(s.available, false);
  assert.equal(s.consent, null);
  assert.equal(parseAvatars({ success: false }), null);
});

t('script estimate and plan line', () => {
  assert.equal(estimateMinutes(''), 0);
  assert.equal(estimateMinutes('hi'), 0.1);
  assert.equal(estimateMinutes(Array(150).fill('w').join(' ')), 1);
  assert.equal(scriptLine('', null), 'Write or paste what the avatar says.');
  assert.equal(scriptLine('hello there', { name: 'Pro', minutes: 20, used: 3.5, enforced: true }), 'About 0.1 min of video. 16.5 of 20 min left this month.');
  assert.match(scriptLine('hello', { name: 'Free', minutes: 0, used: 0, enforced: true }), /not in the Free plan/);
  assert.equal(scriptLine('hello', { name: 'Free', minutes: 0, used: 0, enforced: false }), 'About 0.1 min of video.');
});

t('video rows say what is happening, in place', () => {
  const base = { id: 'v', title: 'Hi', progress: 0, avatar: { kind: 'own', name: 'Me' }, minutes: 0.4, projectId: 'p', createdAt: '' };
  assert.equal(videoLine(videoOf({ ...base, status: 'queued' })), 'Waiting to start');
  assert.equal(videoLine(videoOf({ ...base, status: 'rendering', progress: 0.42 })), 'Making the video, 42%');
  assert.equal(videoLine(videoOf({ ...base, status: 'rendering', progress: 0.97 })), 'Saving to your Library');
  assert.equal(videoLine(videoOf({ ...base, status: 'ready', durationSec: 75 })), '1:15 in your Library');
  assert.equal(videoLine(videoOf({ ...base, status: 'failed', error: 'Script was empty' })), 'Script was empty');
  assert.equal(isWorking(videoOf({ ...base, status: 'rendering' })), true);
  assert.equal(videoOf({ ...base, status: 'weird' }), null);
});

t('avatar lines', () => {
  assert.equal(avatarLine({ id: 's', kind: 'stock', name: 'Anna', status: 'ready' }), 'Stock presenter');
  assert.match(avatarLine({ id: 'a', kind: 'own', name: 'Me', status: 'training' }), /few hours/);
  assert.equal(avatarLine({ id: 'a', kind: 'own', name: 'Me', status: 'ready', consent: { signedName: 'Sam Lee', agreedAt: '', version: '' } }), 'You, signed by Sam Lee');
});

t('request keys are the server\'s token shape and differ', () => {
  const a = newRequestKey();
  assert.match(a, /^[A-Za-z0-9._:-]{1,80}$/);
  assert.notEqual(a, newRequestKey());
});

console.log(`${passed} passed, 0 failed`);
