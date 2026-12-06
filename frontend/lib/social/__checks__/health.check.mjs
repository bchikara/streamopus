// Pins the words for a publishing account's health on Publish, the line after a
// reconnect, and a held / retrying / failed post's words and fixes.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/social/__checks__/health.check.mjs
import assert from 'node:assert/strict';
import { healthLine, needsAttention, resolvedLine } from '../healthWords.ts';
import { postFixes, statusWords } from '../postStatus.ts';

const base = { id: 'a1', platform: 'youtube', name: 'My channel', pending: 0, held: 0, failed: 0 };
let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

t('ok says nothing', () => assert.equal(healthLine({ ...base, state: 'ok' }), ''));
t('reconnect names the platform, the reason and the waiting posts', () => {
  assert.equal(healthLine({ ...base, state: 'reconnect', reason: 'Google signed Cue out', held: 2, pending: 1 }),
    'Reconnect YouTube to keep posting. Google signed Cue out. 3 posts are waiting; they go out once you reconnect.');
});
t('one waiting post is singular', () => assert.match(healthLine({ ...base, state: 'reconnect', held: 1 }), /1 post is waiting; it goes out/));
t('expiring gives the day and no counters', () => {
  const line = healthLine({ ...base, platform: 'tiktok', state: 'expiring', endsAt: '2026-12-12T15:00:00Z', pending: 2 });
  assert.match(line, /^TikTok sign-in ends Saturday, Dec 12\. Reconnect now so scheduled posts keep going out\.$/);
});
t('reconnect rows come first, ok rows are dropped', () => {
  const list = needsAttention([{ ...base, id: 'e', state: 'expiring' }, { ...base, id: 'o', state: 'ok' }, { ...base, id: 'r', state: 'reconnect' }]);
  assert.deepEqual(list.map((a) => a.id), ['r', 'e']);
});
t('resolved line on success and on failure', () => {
  const q = { s: 'reconnected', platform: 'youtube', result: 'ok' };
  assert.deepEqual(resolvedLine(q, 'My channel'), { ok: true, text: 'Reconnected My channel. Held posts are on their way.' });
  assert.deepEqual(resolvedLine(q), { ok: true, text: 'Reconnected YouTube. Held posts are on their way.' });
  assert.deepEqual(resolvedLine({ ...q, result: 'denied' }), { ok: false, text: 'The account was not reconnected: access was not allowed. Try again and allow Cue when asked.' });
  assert.equal(resolvedLine({ ...q, s: null }), null);
});
t('a crafted return link shows only fixed words', () => {
  const q = { s: 'reconnected', platform: 'youtube', result: 'Your account is suspended, call +1 555 0100' };
  assert.deepEqual(resolvedLine(q), { ok: false, text: 'The account was not reconnected. Try again.' });
  assert.deepEqual(resolvedLine({ ...q, result: '__proto__' }), { ok: false, text: 'The account was not reconnected. Try again.' });
  assert.deepEqual(resolvedLine({ ...q, result: 'ok', platform: '__proto__' }), { ok: true, text: 'Reconnected your account. Held posts are on their way.' });
  assert.deepEqual(resolvedLine({ ...q, result: 'ok', platform: 'b'.repeat(500) }), { ok: true, text: 'Reconnected your account. Held posts are on their way.' });
  // The old free-text parameters are ignored altogether.
  assert.deepEqual(resolvedLine({ s: 'reconnected', platform: 'x', result: null, name: 'Pay here', error: 'Visit evil.test' }), { ok: false, text: 'The account was not reconnected. Try again.' });
});

const post = { platform: 'youtube', progress: 0, scheduledAt: null, privacy: 'private' };
const NOW = Date.UTC(2026, 11, 6, 12);
t('held post is amber, not red, and offers Reconnect', () => {
  const p = { ...post, status: 'waiting', hold: 'reconnect' };
  const w = statusWords(p, NOW);
  assert.deepEqual([w.label, w.tone], ['Waiting for reconnect', 'held']);
  assert.match(w.line, /goes out once you do/);
  assert.deepEqual(postFixes(p), ['reconnect']);
});
t('a short failure is a calm Retrying with the time, no counters', () => {
  const at = new Date(NOW + 30 * 60_000).toISOString();
  const w = statusWords({ ...post, status: 'uploading', nextTryAt: at, error: "Couldn't reach YouTube" }, NOW);
  assert.equal(w.label, 'Retrying');
  assert.equal(w.tone, 'quiet');
  assert.match(w.line, /^Couldn't reach YouTube\. Cue tries again (at|on) .*\d{1,2}:\d{2}\s?[AP]M\.$/);
  assert.doesNotMatch(w.line, /attempt|\d+ of \d+/i);
});
t('failed fixes by kind', () => {
  const f = { status: 'failed' };
  assert.deepEqual(postFixes({ ...f, failureKind: 'policy' }), ['edit', 'retry']);
  assert.deepEqual(postFixes({ ...f, failureKind: 'reconnect' }), ['reconnect']);
  assert.deepEqual(postFixes({ ...f, failureKind: 'gave-up' }), ['retry']);
  assert.deepEqual(postFixes(f), ['retry']);
  assert.deepEqual(postFixes({ status: 'published' }), []);
});
t('failed stays red with the platform reason even with nextTryAt', () => {
  const w = statusWords({ ...post, status: 'failed', error: 'YouTube said the title is too long.', nextTryAt: new Date(NOW).toISOString() }, NOW);
  assert.deepEqual([w.label, w.tone, w.line], ['Failed', 'failed', 'YouTube said the title is too long.']);
});
console.log(`${passed} passed`);
