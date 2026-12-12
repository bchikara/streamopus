// Run: node --experimental-strip-types lib/engagement/__checks__/engagement-view.check.mjs
// The engagement report page's reading of the server answer (lib/engagement/report.ts):
// malformed parts dropped (a stream without points is left out, never drawn as zero),
// plain words for drop-offs, alert kinds and tips (Bits are not money), clock text,
// and an empty line for every section.
const R = await import('../report.ts');
let fail = 0;
let pass = 0;
const t = (name, ok, extra = '') => { if (ok) pass++; else fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  ' + extra : '')); };

const raw = {
  session: { id: 'abc', name: 'Friday show', live: false },
  aired: [{ startedAt: 1, endedAt: 2 }, { startedAt: 'x' }],
  viewers: {
    overall: { peak: 35, avg: 20 },
    streams: [
      { startedAt: 1000, endedAt: 9000, points: [{ at: 0, n: 10 }, { at: 30000, n: -4 }, { at: 'x', n: 1 }], peak: 35, peakAtSec: 60, avg: 20, dropOffs: [{ atSec: 60, from: 35, to: 15, lost: 20 }, { nope: 1 }] },
      { startedAt: 2000, endedAt: null, points: [] },
    ],
  },
  chat: { total: 12, platforms: { youtube: 9, watch: 3, bad: -1 }, topChatters: [{ name: 'Sam', platform: 'youtube', messages: 5 }, { name: '', messages: 2 }], perMinute: [[1, 2, 'x']] },
  interact: { polls: [{ question: 'Best?', voters: 4, closed: true }, { voters: 1 }], votes: 4, questions: 2, answered: 1, upvotes: 3 },
  alerts: { total: 3, byKind: { follow: 2, tip: 1 }, paidChat: 1, tips: [{ currency: 'USD', total: 15, count: 2 }, { currency: 'BITS', total: 500, count: 1 }] },
};
const r = R.parseReport(raw);
t('report read', r !== null && r.session.name === 'Friday show');
t('malformed air windows dropped', r.aired.length === 1);
t('a stream with no points is left out', r.viewers.streams.length === 1);
t('bad points dropped, negatives clamped', JSON.stringify(r.viewers.streams[0].points) === JSON.stringify([{ at: 0, n: 10 }, { at: 30000, n: 0 }]));
t('bad drop-offs dropped', r.viewers.streams[0].dropOffs.length === 1);
t('bad platform counts dropped', JSON.stringify(r.chat.platforms) === JSON.stringify({ youtube: 9, watch: 3 }));
t('nameless chatters dropped', r.chat.topChatters.length === 1);
t('chat per minute read as numbers', JSON.stringify(r.chat.perMinute) === JSON.stringify([[1, 2, 0]]));
t('question-less polls dropped', r.interact.polls.length === 1);
t('not an answer: null', R.parseReport(null) === null && R.parseReport({ session: {} }) === null);

t('drop-off line', R.dropLine({ atSec: 60, from: 35, to: 15, lost: 20 }) === 'Lost 20 viewers at 1:00 (35 to 15)');
t('one viewer', R.dropLine({ atSec: 3725, from: 3, to: 2, lost: 1 }) === 'Lost 1 viewer at 1:02:05 (3 to 2)');
t('alert kinds', R.kindLine('follow', 2) === '2 follows' && R.kindLine('subscribe', 1) === '1 subscription');
t('tips as money', R.tipLine({ currency: 'USD', total: 15, count: 2 }) === '$15.00 from 2 tips');
t('Bits are not money', R.tipLine({ currency: 'BITS', total: 500, count: 1 }) === '500 Bits from 1 cheer');
t('an unknown currency keeps the plain form', R.tipLine({ currency: 'ZZZZ', total: 1, count: 1 }).startsWith('ZZZZ 1.00'));
t('platform names', R.platformName('watch') === 'Watch page' && R.platformName('youtube') === 'YouTube' && R.platformName('rumble') === 'Rumble');
t('every section has an empty line', ['viewers', 'live', 'chat', 'interact', 'alerts', 'aired'].every((k) => typeof R.EMPTY[k] === 'string' && R.EMPTY[k].length > 20));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
