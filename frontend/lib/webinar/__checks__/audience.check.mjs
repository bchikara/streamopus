// The watch page's view-only audience: player states, chat merging, and the personal polls/Q&A view.
//   run (from frontend/):  node --experimental-strip-types --no-warnings lib/webinar/__checks__/audience.check.mjs
import assert from 'node:assert/strict';
import { CHAT_KEEP, dropLine, mergeChat, nextPhase, personalView, retryDelayMs, slateCopy } from '../audience.ts';

let passed = 0;
const t = (name, fn) => { try { fn(); passed++; } catch (e) { console.error(`FAIL ${name}`); throw e; } };

t('not live waits with the starting-soon slate', () => {
  assert.equal(nextPhase('connecting', { type: 'refused', waiting: 'not-live' }), 'waiting');
  assert.match(slateCopy('waiting').title, /starting soon/);
});
t('full room waits in line', () => assert.equal(nextPhase('waiting', { type: 'refused', waiting: 'full' }), 'full'));
t('admitted then playing', () => assert.equal(nextPhase(nextPhase('waiting', { type: 'admitted' }), { type: 'playing' }), 'playing'));
t('a stall while playing reconnects in place', () => assert.equal(nextPhase('playing', { type: 'stall' }), 'stalled'));
t('a stall before the first picture is still starting', () => assert.equal(nextPhase('connecting', { type: 'stall' }), 'connecting'));
t('recovering from a stall plays again', () => assert.equal(nextPhase('stalled', { type: 'playing' }), 'playing'));
t('ended stays ended', () => {
  assert.equal(nextPhase('playing', { type: 'ended' }), 'ended');
  assert.equal(nextPhase('ended', { type: 'playing' }), 'ended');
  assert.equal(nextPhase('ended', { type: 'stall' }), 'ended');
});
t('playing has no slate', () => assert.equal(slateCopy('playing'), null));
t('retry backs off to 15 s; full checks every 20 s', () => {
  assert.equal(retryDelayMs('stalled', 0), 2000);
  assert.equal(retryDelayMs('stalled', 10), 15000);
  assert.equal(retryDelayMs('full', 0), 20000);
});

t('chat merges once, in order, capped', () => {
  const a = [{ id: '1', name: 'A', text: 'hi', at: 1 }];
  const merged = mergeChat(a, [{ id: '2', name: 'B', text: 'yo', at: 3 }, { id: '1', name: 'A', text: 'hi', at: 1 }, { id: '3', name: 'C', text: 'x', at: 2 }]);
  assert.deepEqual(merged.map((l) => l.id), ['1', '3', '2']);
  assert.equal(mergeChat(a, a), a);
  const many = Array.from({ length: CHAT_KEEP + 5 }, (_, i) => ({ id: String(i), name: 'n', text: 't', at: i }));
  assert.equal(mergeChat([], many).length, CHAT_KEEP);
  assert.deepEqual(dropLine(merged, '3').map((l) => l.id), ['1', '2']);
});

const tally = { voters: 3, options: [{ id: 'o1', label: 'A', votes: 2, pct: 67, correct: false }], words: [] };
const raw = {
  polls: [
    { id: 'p1', kind: 'single', question: 'Q', options: [{ id: 'o1', label: 'A' }], quiz: false, status: 'open', showResults: true, openedAt: 1, mine: null, results: null },
    { id: 'p2', kind: 'single', question: 'R', options: [{ id: 'o1', label: 'A' }], quiz: false, status: 'closed', showResults: false, openedAt: 1, mine: null, results: null },
  ],
  questions: [{ id: 'q1', text: 'Why', name: 'Sam', anonymous: false, at: 1, votes: 2, status: 'approved', answered: false, pinned: false, mine: false, upvoted: false }],
  qa: { anonymous: false, moderate: false, open: true }, air: null, leaderboard: [], rev: 4,
  tallies: { p1: tally, p2: tally },
};
t('results stay hidden until I vote', () => assert.equal(personalView(raw, { votes: {}, upvoted: new Set(), asked: new Set() }, 's').polls[0].results, null));
t('results show after my vote; closed polls always', () => {
  const v = personalView(raw, { votes: { p1: ['o1'] }, upvoted: new Set(), asked: new Set() }, 's');
  assert.deepEqual(v.polls[0].mine, ['o1']);
  assert.equal(v.polls[0].results, tally);
  assert.equal(v.polls[1].results, tally);
});
t('my upvotes and my questions are marked', () => {
  const v = personalView(raw, { votes: {}, upvoted: new Set(['q1']), asked: new Set(['q1']) }, 's');
  assert.equal(v.questions[0].upvoted, true);
  assert.equal(v.questions[0].mine, true);
  assert.equal(v.sessionId, 's');
});

console.log(`audience: ${passed} passed`);
