// Standalone check for the per-session engagement report rules (utils/engagementReport.ts).
//
//   run (from backend/):  npx tsx src/utils/__checks__/engagement-report.check.ts
//
// Asserts: concurrent viewers sum the destinations that counted on a 30 s grid, each holding
// its last reading; a destination that could not count adds nothing (no stream at all = null,
// never zero); peak and average; drop-offs are real falls (share and size), largest first, and
// the end of the stream is not one; chat per minute from the stream's start; polls and Q&A as
// used (hidden questions left out); alerts by kind and tips per currency, never summed across.

import { alertsSummary, chatPerMinute, dropOffs, interactSummary, overallViewers, streamViewers } from '../engagementReport';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean, extra = ''): void => {
  if (ok) passed++; else failed++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra ? `  ${extra}` : ''}\n`);
};

const yt = { status: 'counting', points: [{ at: 0, n: 10 }, { at: 30_000, n: 20 }, { at: 60_000, n: 30 }, { at: 90_000, n: 12 }, { at: 120_000, n: 12 }] };
const watch = { status: 'counting', points: [{ at: 30_000, n: 5 }, { at: 90_000, n: 3 }] };
const rtmp = { status: 'unsupported', points: [] };
const s = streamViewers({ startedAt: 1000, endedAt: 200_000, dests: [yt, watch, rtmp] });
t('viewers summed per 30 s, each holding its last reading', JSON.stringify(s?.points.map((p) => p.n)) === JSON.stringify([10, 25, 35, 15, 15]), JSON.stringify(s?.points));
t('peak and when', s?.peak === 35 && s.peakAtSec === 60);
t('average of the series', s?.avg === 20);
t('no destination counted: null, not zero', streamViewers({ startedAt: 0, endedAt: 1, dests: [rtmp, { status: 'not-connected', points: [] }] }) === null);
t('bad readings dropped', streamViewers({ startedAt: 0, endedAt: 1, dests: [{ status: 'counting', points: [{ at: Number.NaN, n: 3 }, { at: 0, n: -1 }] }] }) === null);

const drops = s?.dropOffs ?? [];
t('one drop-off: 35 to 15 at 1:00', drops.length === 1 && drops[0].atSec === 60 && drops[0].from === 35 && drops[0].to === 15 && drops[0].lost === 20, JSON.stringify(drops));
const series = [{ at: 0, n: 100 }, { at: 30_000, n: 95 }, { at: 60_000, n: 99 }, { at: 90_000, n: 60 }, { at: 120_000, n: 70 }, { at: 150_000, n: 40 }, { at: 180_000, n: 0 }];
const d2 = dropOffs(series);
t('small wobbles are not drop-offs', !d2.some((d) => d.atSec === 0));
t('largest first', d2[0]?.lost >= (d2[1]?.lost ?? 0), JSON.stringify(d2));
t('the end of the stream is not a drop-off', !d2.some((d) => d.to === 0), JSON.stringify(d2));
t('a tiny audience losing one person is not a drop-off', dropOffs([{ at: 0, n: 3 }, { at: 30_000, n: 2 }, { at: 60_000, n: 2 }]).length === 0);

const all = overallViewers(s ? [s] : []);
t('overall peak and average', all?.peak === 35 && all.avg === 20);
t('no streams: null', overallViewers([]) === null);

const per = chatPerMinute([1000, 5000, 61_000, 62_000, 63_000, -5, 999_999_999], 0, 180_000);
t('chat per minute from the start', JSON.stringify(per) === JSON.stringify([2, 3, 0]), JSON.stringify(per));

const i = interactSummary(
  [{ question: 'Best?', status: 'closed', voters: 12 }, { question: 'Next?', status: 'open', voters: 3 }],
  [{ answered: true, upvotes: 4, status: 'approved' }, { answered: false, upvotes: 1, status: 'pending' }, { answered: false, upvotes: 9, status: 'hidden' }],
);
t('polls with voters', i.polls.length === 2 && i.votes === 15 && i.polls[0].closed && !i.polls[1].closed);
t('questions: hidden left out', i.questions === 2 && i.answered === 1 && i.upvotes === 5);

const a = alertsSummary(
  [{ kind: 'follow' }, { kind: 'follow' }, { kind: 'tip', amount: 5, currency: 'USD' }, { kind: 'tip', amount: 2.5, currency: 'EUR' }, { kind: 'raid', amount: 40 }],
  [{ kind: 'superchat', amount: 10, currency: 'USD' }, { kind: 'bits', amount: 500, currency: 'BITS' }, { kind: 'member', amount: 0, currency: 'USD' }],
);
t('alerts by kind', a.total === 5 && a.byKind.follow === 2 && a.byKind.raid === 1);
t('tips per currency, paid chat included, never mixed', JSON.stringify(a.tips.find((x) => x.currency === 'USD')) === JSON.stringify({ currency: 'USD', total: 15, count: 2 })
  && a.tips.some((x) => x.currency === 'EUR' && x.total === 2.5) && a.tips.some((x) => x.currency === 'BITS' && x.total === 500));
t('a raid size is not money', !a.tips.some((x) => x.total === 40));
t('nothing at all: empty', alertsSummary([], []).total === 0 && alertsSummary([], []).tips.length === 0);

process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
