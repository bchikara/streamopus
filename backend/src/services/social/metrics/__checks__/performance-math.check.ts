/**
 * Content performance, the pure part (services/social/metrics/performanceMath.ts):
 * rollups never add a metric a platform does not give, the top list ranks
 * by views (impressions for LinkedIn), "what worked" compares each post with
 * its own platform, waits for enough posts and names only clear winners,
 * and the CSV is formula-safe. Also the score-learning hook.
 *
 *   run: npx tsx src/services/social/metrics/__checks__/performance-math.check.ts   (no database, no network)
 */
process.env.REDIS_HOST = '127.0.0.1';
process.env.REDIS_PORT = '1';

import { byPlatform, byShow, csvCell, dayPart, hookKind, lengthBucket, lifts, MIN_POSTS, performanceCsv, topContent, whatWorked, type PerfRow } from '../performanceMath';
import { onWorkedSignals, publishWorkedSignals } from '../learningHook';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
}

let n = 0;
const row = (o: Partial<PerfRow>): PerfRow => ({
  id: `p${++n}`, platform: 'youtube', title: `Post ${n}`, publishedAt: '2026-12-01T10:00:00Z', kind: 'clip', show: 'Show A', showId: 'a', accountName: 'Ch',
  values: {}, partial: false, hour: 10, weekday: 1, ...o,
});

function rollups(): void {
  const rows = [
    row({ values: { views: 100, likes: 5 }, retention: 0.5 }), row({ values: { views: 300, likes: 1, shares: 2 }, retention: 0.7 }),
    row({ platform: 'linkedin', show: 'Show B', showId: 'b', values: { impressions: 900, likes: 3 } }),
  ];
  const p = byPlatform(rows, { youtube: 'YouTube', linkedin: 'LinkedIn' });
  const yt = p.find((x) => x.key === 'youtube');
  check(yt?.posts === 2 && yt.totals.views === 400 && yt.totals.likes === 6 && yt.totals.shares === 2 && yt.avgRetention === 0.6, 'rollup: YouTube summed', yt);
  const li = p.find((x) => x.key === 'linkedin');
  check(li?.totals.views === undefined && li?.totals.impressions === 900, 'rollup: LinkedIn has no views (absent, not 0)', li);
  const s = byShow(rows);
  check(s.length === 2 && s[0].label === 'Show B', 'rollup per show, biggest first', s.map((x) => x.label));
  const top = topContent([...rows, row({ values: {} })]);
  check(top.length === 3 && top[0].platform === 'linkedin' && top[1].values.views === 300, 'top: by views or impressions, posts without a number left out', top.map((t) => t.id));
}

function worked(): void {
  check(lengthBucket(20) === 'under 30 s' && lengthBucket(45) === '30-60 s' && lengthBucket(75) === '60-90 s' && lengthBucket(120) === '90 s or longer' && lengthBucket(undefined) === undefined, 'length buckets');
  check(hookKind('Why do podcasts fail?') === 'a question' && hookKind('Three things nobody tells you.') === 'talking to "you"' && hookKind('I lost 40 pounds.') === 'a number' && hookKind('This changed everything.') === 'a statement' && hookKind('') === undefined, 'hook kinds');
  check(dayPart(8) === 'morning' && dayPart(13) === 'afternoon' && dayPart(19) === 'evening' && dayPart(2) === 'night', 'day parts');
  const few = Array.from({ length: MIN_POSTS - 1 }, () => row({ values: { views: 10 } }));
  const w0 = whatWorked(few);
  check(!w0.enough && w0.posts === MIN_POSTS - 1 && w0.lines.length === 0, 'what worked: waits for enough posts', w0);
  const rows = [
    row({ lengthSec: 40, hook: 'Why do shows die?', topic: 'insight', hour: 18, values: { views: 900 } }),
    row({ lengthSec: 45, hook: 'How I doubled it?', topic: 'insight', hour: 19, values: { views: 800 } }),
    row({ lengthSec: 50, hook: 'What would you do?', topic: 'laugh', hour: 20, values: { views: 1000 } }),
    row({ lengthSec: 120, hook: 'This is long.', topic: 'laugh', hour: 9, values: { views: 100 } }),
    row({ lengthSec: 130, hook: 'Another long one.', topic: 'story', hour: 9, values: { views: 120 } }),
    row({ lengthSec: 140, hook: 'Last long one.', topic: 'story', hour: 10, values: { views: 90 } }),
    row({ platform: 'tiktok', lengthSec: 40, hook: 'Why not?', hour: 18, values: { views: 50000 } }),
    row({ platform: 'tiktok', lengthSec: 130, hook: 'Plain.', hour: 9, values: { views: 5000 } }),
  ];
  const l = lifts(rows);
  check(Math.abs((l.get(rows[6].id) ?? 0) - (50000 / 27500)) < 0.01, 'lift: against its own platform median, never across platforms', l.get(rows[6].id));
  const w = whatWorked(rows);
  const byDim = Object.fromEntries(w.signals.map((s) => [s.dimension, s]));
  check(w.enough && byDim.length?.group === '30-60 s' && byDim.length.lift >= 1.15, 'what worked: 30-60 s clips win', w.signals);
  check(byDim.hook?.group === 'a question', 'what worked: question hooks win', byDim.hook);
  check(byDim.time?.group === 'evening', 'what worked: evening posting wins', byDim.time);
  check(w.lines.some((x) => x.startsWith('Clips 30-60 s long got') && x.includes('x your usual views')), 'what worked: plain sentences', w.lines);
  const flat = Array.from({ length: 8 }, (_, i) => row({ lengthSec: i % 2 ? 40 : 120, values: { views: 100 } }));
  check(whatWorked(flat).signals.length === 0, 'what worked: no winner when nothing stands out');
}

function csv(): void {
  check(csvCell('=HYPERLINK("x")') === '"\'=HYPERLINK(""x"")"' && csvCell('+1') === "'+1" && csvCell('@a') === "'@a", 'csv: formulas neutralised', csvCell('=HYPERLINK("x")'));
  check(csvCell('a, b') === '"a, b"' && csvCell(undefined) === '' && csvCell(5) === '5', 'csv: quoting and empty');
  const out = performanceCsv([row({ title: '=cmd|x', values: { views: 7 }, url: 'https://youtu.be/x' })]);
  const lines = out.trim().split('\r\n');
  check(lines.length === 2 && lines[0].startsWith('published_at,platform') && lines[1].includes("'=cmd|x") && lines[1].includes(',7,'), 'csv: header and a safe row', lines);
}

async function hook(): Promise<void> {
  const got: string[] = [];
  const off = onWorkedSignals((ws, s) => { got.push(`${ws}:${s.length}`); });
  const bad = onWorkedSignals(() => { throw new Error('boom'); });
  publishWorkedSignals('w1', [{ dimension: 'length', group: '30-60 s', lift: 2, posts: 3 }]);
  await new Promise((r) => setTimeout(r, 20));
  check(got[0] === 'w1:1', 'hook: listeners get the signals', got);
  off(); bad();
  publishWorkedSignals('w2', []);
  await new Promise((r) => setTimeout(r, 20));
  check(got.length === 1, 'hook: unregistered listeners hear nothing');
}

async function main(): Promise<void> {
  rollups();
  worked();
  csv();
  await hook();
  process.stdout.write(`performance-math: ${passed} passed, ${failed} failed\n`);
  if (failed) process.exit(1);
}
void main();
