// Pins sending several drafted replies at once from the comment inbox.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/engage/__checks__/bulk.check.mjs
import assert from 'node:assert/strict';
import { platformsLine, replyText, resultLine, sendAll, sendable, stopsTheRest } from '../bulk.ts';

let passed = 0;
const t = async (name, fn) => { try { await fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };
const NAME = { youtube: 'YouTube', instagram: 'Instagram', facebook: 'Facebook' };
const name = (p) => NAME[p] ?? p;
const c = (over) => ({ id: 'a', status: 'new', category: 'question', platform: 'youtube', author: 'Ana', draft: { text: 'Thanks!' }, ...over });

await t('a waiting comment with a draft can be sent', () => assert.equal(sendable(c({}), {}), true));
await t('escalated comments can be answered too', () => assert.equal(sendable(c({ status: 'escalated' }), {}), true));
await t('never an empty reply', () => {
  assert.equal(sendable(c({ draft: undefined }), {}), false);
  assert.equal(sendable(c({ draft: { text: '   ' } }), {}), false);
  assert.equal(sendable(c({}), { a: '  ' }), false, 'the pane emptied it');
});
await t('the pane text wins over the saved draft', () => {
  assert.equal(replyText(c({}), { a: ' Edited ' }), 'Edited');
  assert.equal(sendable(c({ draft: undefined }), { a: 'Typed in the pane' }), true);
});
await t('spam, abuse and answered comments are never bulk sent', () => {
  assert.equal(sendable(c({ category: 'spam' }), {}), false);
  assert.equal(sendable(c({ category: 'abuse' }), {}), false);
  for (const status of ['sent', 'sending', 'hidden', 'done', 'answered']) assert.equal(sendable(c({ status }), {}), false, status);
});
await t('platforms line', () => {
  assert.equal(platformsLine([{ platform: 'youtube' }], name), '1 reply on YouTube');
  assert.equal(platformsLine([{ platform: 'instagram' }, { platform: 'youtube' }, { platform: 'youtube' }, { platform: 'facebook' }], name), '2 replies on YouTube, 1 on Facebook and 1 on Instagram');
  assert.equal(platformsLine([], name), '');
});
await t('what stops the rest', () => {
  assert.equal(stopsTheRest({ ok: false, message: 'quota', code: 'quota' }), true);
  assert.equal(stopsTheRest({ ok: false, message: 'plan', code: 'read-only' }), true);
  assert.equal(stopsTheRest({ ok: false, message: 'That is a lot of replies in one hour.' }), true, 'the limiter sends no code');
  assert.equal(stopsTheRest({ ok: false, message: 'gone', code: 'gone' }), false);
  assert.equal(stopsTheRest({ ok: false, message: 'busy', code: 'busy' }), false);
  assert.equal(stopsTheRest({ ok: true }), false);
});
await t('sends one after another and reports each', async () => {
  const calls = [];
  const seen = [];
  const out = await sendAll(
    [{ id: '1', author: 'A', text: 'hi' }, { id: '2', author: 'B', text: 'yo' }, { id: '3', author: 'C', text: '' }, { id: '4', author: 'D', text: 'ok' }],
    async (id, text) => { calls.push(`${id}:${text}`); return id === '2' ? { ok: false, message: 'Comments are off.', code: 'gone' } : { ok: true }; },
    (r) => seen.push(r.state),
  );
  assert.deepEqual(calls, ['1:hi', '2:yo', '4:ok'], 'an empty one is never sent');
  assert.deepEqual(seen, ['sent', 'failed', 'not-sent', 'sent']);
  assert.equal(out[1].message, 'Comments are off.');
  assert.equal(resultLine(out), 'Sent 2 of 4.');
});
await t('the hourly limit stops the rest without calling the server', async () => {
  const calls = [];
  const out = await sendAll(
    [{ id: '1', author: 'A', text: 'a' }, { id: '2', author: 'B', text: 'b' }, { id: '3', author: 'C', text: 'c' }],
    async (id) => { calls.push(id); return id === '1' ? { ok: true } : { ok: false, message: 'That is a lot of replies in one hour.' }; },
    () => {},
  );
  assert.deepEqual(calls, ['1', '2']);
  assert.deepEqual(out.map((r) => r.state), ['sent', 'failed', 'not-sent']);
  assert.equal(out[2].message, 'Not sent: That is a lot of replies in one hour.');
});

console.log(`bulk replies: ${passed} passed`);
