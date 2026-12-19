// run: node load/__checks__/stats.check.mjs (from scripts/)
// Percentile, summary and verdict math of the load kit, plus the markdown report.
import { judge, mbPerSec, percentile, summarize, summarizeAll } from '../lib/stats.mjs';
import { toMarkdown, verdictsFor } from '../lib/report.mjs';

let pass = 0;
let fail = 0;
/** @param {string} name @param {unknown} got @param {unknown} want */
const ok = (name, got, want) => {
  if (JSON.stringify(got) === JSON.stringify(want)) pass++;
  else { fail++; process.stdout.write(`FAIL ${name}: got ${JSON.stringify(got)} want ${JSON.stringify(want)}\n`); }
};

const hundred = Array.from({ length: 100 }, (_, i) => i + 1);
ok('p50 of 1..100', percentile(hundred, 50), 50);
ok('p95 of 1..100', percentile(hundred, 95), 95);
ok('p99 of 1..100', percentile(hundred, 99), 99);
ok('p100 is the max', percentile(hundred, 100), 100);
ok('p0 is the min', percentile(hundred, 0), 1);
ok('empty is null', percentile([], 95), null);
ok('one value is every percentile', [percentile([7], 50), percentile([7], 99)], [7, 7]);
ok('nearest rank rounds up (p50 of 4 values is the 2nd)', percentile([10, 20, 30, 40], 50), 20);
ok('p95 of 10 values is the 10th', percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10);
ok('p90 of 10 values is the 9th', percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90), 9);

/** @param {number} ms @param {boolean} [good] @param {number | string} [status] */
const sample = (ms, good = true, status = 200) => ({ label: 'a', ok: good, status, ms });
const s = summarize('a', [sample(30), sample(10), sample(20), sample(400, false, 500), sample(40, false, 429)], 2);
ok('count', s.count, 5);
ok('errors and rate', [s.errors, s.errorRate], [2, 0.4]);
ok('rate per second', s.rps, 2.5);
ok('latency sorted before percentiles', [s.min, s.p50, s.max], [10, 30, 400]);
ok('mean', s.mean, 100);
ok('status counts', s.statuses, { 200: 3, 500: 1, 429: 1 });
const empty = summarize('none', [], 10);
ok('empty summary', [empty.count, empty.errorRate, empty.p95, empty.rps], [0, 0, null, 0]);
ok('zero window gives rate 0', summarize('a', [sample(1)], 0).rps, 0);

const grouped = summarizeAll([{ label: 'x', ok: true, status: 200, ms: 1 }, { label: 'y', ok: true, status: 200, ms: 2 }, { label: 'x', ok: true, status: 200, ms: 3 }], 1);
ok('grouped by label in first-seen order', grouped.map((g) => [g.label, g.count]), [['x', 2], ['y', 1]]);

const fast = summarize('api', hundred.map((n) => sample(n)), 10);
ok('passes under the p95 target', judge(fast, [{ label: 'api', p95Ms: 300 }])?.pass, true);
ok('fails over the p95 target', judge(fast, [{ label: 'api', p95Ms: 90 }])?.reasons, ['p95 95 ms > 90 ms']);
ok('wildcard target applies', judge(fast, [{ label: '*', maxErrorRate: 0 }])?.pass, true);
ok('no target, no verdict', judge(fast, [{ label: 'other', p95Ms: 1 }]), null);
ok('min rate', judge(fast, [{ label: 'api', minRps: 20 }])?.reasons, ['rate 10/s < 20/s']);
ok('error rate over the cap', judge(s, [{ label: 'a', maxErrorRate: 0.1 }])?.reasons, ['errors 40% > 10%']);
ok('expected 429 seen', judge(s, [{ label: 'a', expectStatus: '429' }])?.pass, true);
ok('expected 429 missing', judge(fast, [{ label: 'api', expectStatus: '429' }])?.reasons, ['never saw 429']);
ok('a target for a step that never ran fails', verdictsFor([fast], [{ label: 'gone', p95Ms: 1 }]), [{ label: 'gone', pass: false, reasons: ['step never ran'] }]);
ok('MB/s', mbPerSec(50_000_000, 2000), 25);
ok('MB/s with no time', mbPerSec(1, 0), 0);

const md = toMarkdown({ script: 't', target: 'https://api.staging.x', startedAt: '2026-01-01T00:00:00.000Z', durationSec: 10, settings: { a: 1 }, steps: [fast], targets: [], verdicts: [{ label: 'api', pass: false, reasons: ['slow'] }], notes: ['n1'] });
ok('report has the table row', md.includes('| api | 100 | 10 | 0% | 50 | 95 | 99 | 100 | 200:100 |'), true);
ok('report lists the verdict', md.includes('- FAIL api: slow'), true);
ok('report lists notes', md.includes('- n1'), true);

process.stdout.write(`${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
