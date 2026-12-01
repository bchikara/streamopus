// Pins the comment inbox's words and selection rules.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/engage/__checks__/inbox.check.mjs
import assert from 'node:assert/strict';
import { autopilotLine, canReply, categoryTone, FILTERS, FILTER_LABEL, isFilter, nextIndex, shortAgo, stateLine } from '../inbox.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };
const NOW = Date.UTC(2026, 10, 30, 18);

t('every filter has a label', () => { for (const f of FILTERS) assert.ok(FILTER_LABEL[f]); });
t('filters are checked', () => { assert.equal(isFilter('todo'), true); assert.equal(isFilter('everything'), false); });
t('red only for abuse', () => {
  assert.equal(categoryTone('abuse'), 'alert');
  assert.equal(categoryTone('spam'), 'quiet');
  assert.equal(categoryTone('negative'), 'quiet');
  assert.equal(categoryTone('praise'), 'lime');
});
t('state lines', () => {
  assert.equal(stateLine({ status: 'sent', reply: { by: 'autopilot' } }), 'Answered by autopilot.');
  assert.equal(stateLine({ status: 'sent', reply: { by: 'person' } }), 'Answered from Cue.');
  assert.equal(stateLine({ status: 'hidden', hiddenOnPlatform: false }), 'Hidden here. Still visible on the platform.');
  assert.equal(stateLine({ status: 'new', sendError: 'Comments are turned off on this video.' }), 'Comments are turned off on this video.');
  assert.equal(stateLine({ status: 'new' }), '');
});
t('reply only while waiting', () => { assert.equal(canReply('new'), true); assert.equal(canReply('escalated'), true); assert.equal(canReply('sent'), false); assert.equal(canReply('hidden'), false); });
t('selection after a comment leaves', () => {
  assert.equal(nextIndex(0, 3), 0, 'first gone: the new first');
  assert.equal(nextIndex(2, 3), 1, 'last gone: the one above');
  assert.equal(nextIndex(1, 3), 1, 'middle gone: the next one down');
  assert.equal(nextIndex(0, 1), -1, 'none left');
});
t('short ago', () => {
  assert.equal(shortAgo(new Date(NOW - 30_000).toISOString(), NOW), 'just now');
  assert.equal(shortAgo(new Date(NOW - 5 * 60_000).toISOString(), NOW), '5 min');
  assert.equal(shortAgo(new Date(NOW - 3 * 3_600_000).toISOString(), NOW), '3 h');
  assert.equal(shortAgo(new Date(NOW - 2 * 86_400_000).toISOString(), NOW), '2 d');
});
t('autopilot line', () => {
  assert.equal(autopilotLine({ on: false, dailyCap: 20, sentToday: 0 }), 'Off. Every reply waits for you.');
  assert.equal(autopilotLine({ on: true, dailyCap: 20, sentToday: 3 }), 'Thanks people for kind words, up to 20 a day. 3 sent today.');
});

console.log(`${passed} passed`);
