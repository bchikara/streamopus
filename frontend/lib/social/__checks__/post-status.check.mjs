// Pins the plain words for a post's status and the calendar grouping.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/social/__checks__/post-status.check.mjs
import assert from 'node:assert/strict';
import { byDay, postFixes, statusWords } from '../postStatus.ts';
import { xLength } from '../xText.ts';

const NOW = Date.UTC(2026, 10, 27, 18);
const base = { platform: 'youtube', progress: 0, scheduledAt: null, privacy: 'private' };
let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

t('uploading shows percent', () => assert.equal(statusWords({ ...base, status: 'uploading', progress: 0.426 }, NOW).label, 'Uploading 43%'));
t('processing names the platform', () => assert.equal(statusWords({ ...base, status: 'processing' }, NOW).label, 'Processing on YouTube'));
t('published private says so', () => assert.equal(statusWords({ ...base, status: 'published' }, NOW).line, 'On YouTube as private.'));
t('failed carries the reason and is red', () => {
  const w = statusWords({ ...base, status: 'failed', error: 'YouTube did not accept the title.' }, NOW);
  assert.deepEqual([w.label, w.line, w.tone], ['Failed', 'YouTube did not accept the title.', 'failed']);
});
t('tiktok inbox', () => assert.equal(statusWords({ ...base, platform: 'tiktok', status: 'inbox' }, NOW).label, 'In your TikTok drafts'));
t('scheduled in the future is quiet', () => {
  const w = statusWords({ ...base, status: 'scheduled', scheduledAt: new Date(NOW + 2 * 86_400_000).toISOString() }, NOW);
  assert.equal(w.tone, 'quiet');
  assert.match(w.line, /^Goes to YouTube /);
});
t('quota wait is calm, not failed', () => assert.equal(statusWords({ ...base, status: 'waiting', error: 'used up' }, NOW).tone, 'quiet'));
t('grouped by day, newest first', () => {
  const g = byDay([
    { id: 'a', scheduledAt: null, createdAt: new Date(NOW).toISOString() },
    { id: 'b', scheduledAt: new Date(NOW + 86_400_000).toISOString(), createdAt: new Date(NOW).toISOString() },
  ], NOW);
  assert.deepEqual(g.map((d) => [d.label, d.posts.map((p) => p.id)]), [['Tomorrow', ['b']], ['Today', ['a']]]);
});
t('linkedin and x are named', () => {
  assert.equal(statusWords({ ...base, platform: 'linkedin', status: 'processing' }, NOW).label, 'Processing on LinkedIn');
  assert.equal(statusWords({ ...base, platform: 'x', status: 'published', privacy: 'public' }, NOW).line, 'Live on X.');
});
t('x weighted length matches the backend rule', () => {
  assert.equal(xLength('hello'), 5);
  assert.equal(xLength('日本'), 4);
  assert.equal(xLength('see https://example.com/long/path ok'), 4 + 23 + 3);
});
t('a post of a trashed recording is held, amber, with no fix', () => {
  const w = statusWords({ ...base, status: 'waiting', hold: 'trash' }, NOW);
  assert.equal(w.label, 'Held: recording in Trash');
  assert.equal(w.tone, 'held');
  assert.deepEqual(postFixes({ status: 'waiting', hold: 'trash' }), []);
});
console.log(`${passed} passed`);
