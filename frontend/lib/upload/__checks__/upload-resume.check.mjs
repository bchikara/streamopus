// Run: node --experimental-strip-types lib/upload/__checks__/upload-resume.check.mjs
// Resumable, batched uploads (lib/upload/retry.ts, scheduler.ts, resumePlan.ts):
// backoff grows and is capped, with jitter in bounds; network drops are retried
// (an offline wait does not use up tries), refusals are not, a gone upload is
// reported at once, a pause stops retrying; two files at a time and four parts
// at a time, never more, stopping on the first failure or a pause; speed and
// time left; parts laid out, held parts kept only at the right size; a
// re-picked file matches by name, size, last modified and its edge hash.
const R = await import('../retry.ts');
const S = await import('../scheduler.ts');
const P = await import('../resumePlan.ts');
let fail = 0;
let n = 0;
const t = (name, ok, extra = '') => { n++; if (!ok) fail++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra !== '' ? '  ' + JSON.stringify(extra) : '')); };
const MB = 1024 * 1024;

// Backoff
const noJitter = { ...R.PART_BACKOFF, jitter: 0 };
t('backoff: 1, 2, 4, 8 s', [0, 1, 2, 3].map((a) => R.backoffDelay(a, noJitter)).join() === '1000,2000,4000,8000');
t('backoff: capped at 30 s', R.backoffDelay(12, noJitter) === 30_000);
const lo = R.backoffDelay(2, R.PART_BACKOFF, () => 0);
const hi = R.backoffDelay(2, R.PART_BACKOFF, () => 0.999999);
t('backoff: jitter within +-25%', lo === 3000 && hi <= 5000 && hi >= 4999, { lo, hi });

// Classification
t('status: no answer is network', R.classifyStatus(undefined) === 'network' && R.classifyStatus(0) === 'network');
t('status: 5xx / 429 / 408 retried', ['500', '503', '429', '408'].every((s) => R.classifyStatus(Number(s)) === 'retry'));
t('status: 404 gone, 403 / 413 / 402 fatal', R.classifyStatus(404) === 'gone' && [403, 413, 402, 400].every((s) => R.classifyStatus(s) === 'fatal'));
t('error: fetch TypeError is network', R.classifyError(new TypeError('Failed to fetch')) === 'network');
t('error: stopped is never retried', R.classifyError(new R.Stopped()) === 'fatal');

// withRetry
const env = (over = {}) => { const log = { sleeps: [], onlineWaits: 0 }; return { log, env: { sleep: async (ms) => { log.sleeps.push(ms); }, waitOnline: async () => { log.onlineWaits++; }, stopped: () => false, random: () => 0.5, ...over } }; };
{
  const { log, env: e } = env();
  let calls = 0;
  const v = await R.withRetry(async () => { calls++; if (calls < 3) throw new R.HttpFailure('drop', undefined); return 'etag'; }, e);
  t('retry: network drop retried until it works', v === 'etag' && calls === 3 && log.sleeps.join() === '1000,2000', log);
  t('retry: waits for the network after a drop', log.onlineWaits === 2);
}
{
  const { env: e } = env();
  let calls = 0;
  const err = await R.withRetry(async () => { calls++; throw new R.HttpFailure('storage full', 402); }, e).catch((x) => x);
  t('retry: refusal not retried', calls === 1 && err.status === 402);
}
{
  const { env: e } = env();
  let calls = 0;
  const err = await R.withRetry(async () => { calls++; throw new R.HttpFailure('gone', 404); }, e).catch((x) => x);
  t('retry: gone reported at once', calls === 1 && R.classifyError(err) === 'gone');
}
{
  const { env: e } = env({ attempts: 4 });
  let calls = 0;
  const err = await R.withRetry(async () => { calls++; throw new R.HttpFailure('busy', 503); }, e).catch((x) => x);
  t('retry: gives up after its tries', calls === 4 && err.status === 503);
}
{
  let stop = false;
  const { env: e } = env({ stopped: () => stop });
  let calls = 0;
  const err = await R.withRetry(async () => { calls++; stop = true; throw new R.HttpFailure('drop', undefined); }, e).catch((x) => x);
  t('retry: pause stops retrying', calls === 1 && err instanceof R.Stopped);
}

// Scheduler
const jobs = (states) => states.map((state, i) => ({ id: `j${i}`, state }));
t('files: two at a time from empty', S.pickToStart(jobs(['queued', 'queued', 'queued'])).join() === 'j0,j1');
t('files: one slot left', S.pickToStart(jobs(['uploading', 'queued', 'queued'])).join() === 'j1');
t('files: none while two going', S.pickToStart(jobs(['uploading', 'uploading', 'queued'])).length === 0);
t('files: paused ones free their slot, kept in order', S.pickToStart(jobs(['paused', 'done', 'queued', 'stopped', 'queued'])).join() === 'j2,j4');
{
  let active = 0;
  let peak = 0;
  const seen = [];
  await S.runPool([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], S.MAX_PARTS, async (x) => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 2 + (x % 3))); seen.push(x); active--; });
  t('parts: four at a time, never more', peak === 4 && seen.length === 10, { peak });
}
{
  const started = [];
  const err = await S.runPool([1, 2, 3, 4, 5, 6, 7, 8], 2, async (x) => { started.push(x); await new Promise((r) => setTimeout(r, 1)); if (x === 2) throw new Error('bad part'); }).catch((e) => e);
  t('parts: first failure stops new ones and is thrown', err.message === 'bad part' && started.length <= 4, started);
}
{
  let stop = false;
  const started = [];
  await S.runPool([1, 2, 3, 4, 5, 6], 2, async (x) => { started.push(x); if (x === 2) stop = true; }, () => stop);
  t('parts: pause stops starting new ones', started.length === 2, started);
}
const samples = [{ at: 0, bytes: 0 }, { at: 1000, bytes: 2e6 }, { at: 2000, bytes: 4e6 }];
t('speed: 2 MB/s over the window', S.rateOf(samples, 2000) === 2e6);
t('speed: old samples left out', S.rateOf([{ at: 0, bytes: 0 }, ...samples.slice(1).map((s) => ({ ...s, at: s.at + 20_000 }))], 22_000) === 2e6);
t('time left: 10 MB at 2 MB/s', S.secondsLeft(10e6, 2e6) === 5 && S.secondsLeft(1, 0) === null);
t('text: speed and time left', S.speedText(4.2e6) === '4.2 MB/s' && S.timeLeftText(45) === '45 s left' && S.timeLeftText(185) === '3 min left' && S.timeLeftText(3900) === '1 h 5 min left');
t('overall: done full, failed left out', Math.round(S.overallPercent([{ state: 'done', loaded: 0, size: 100 }, { state: 'uploading', loaded: 50, size: 100 }, { state: 'failed', loaded: 0, size: 800 }])) === 75);

// Part layout and resume planning
const size = 12 * MB + 7;
const layout = P.partLayout(size, 5 * MB);
t('layout: 3 parts, last one short', layout.length === 3 && layout[2].end - layout[2].start === 2 * MB + 7 && layout[0].partNumber === 1);
const plan = P.planResume(size, 5 * MB, [{ partNumber: 1, size: 5 * MB }, { partNumber: 3, size: 4 }, { partNumber: 9, size: 5 * MB }]);
t('resume: held part kept, wrong-sized part sent again, stray ignored', plan.done.join() === '1' && plan.todo.join() === '2,3' && plan.doneBytes === 5 * MB, plan);
t('resume: all held means nothing to send', P.planResume(size, 5 * MB, layout.map((p) => ({ partNumber: p.partNumber, size: p.end - p.start }))).todo.length === 0);
t('resume: another part size means start over', P.planResume(size, 6 * MB, [{ partNumber: 1, size: 5 * MB }]).done.length === 0);

// Fingerprint and matching
const bytes = new Uint8Array(3 * MB).map((_, i) => (i * 31) % 251);
const fileA = new File([bytes], 'Episode 12.mp4', { lastModified: 1_700_000_000_000 });
const edited = bytes.slice(); edited[edited.length - 10] ^= 1;
const fileB = new File([edited], 'Episode 12.mp4', { lastModified: 1_700_000_000_000 });
const middle = bytes.slice(); middle[Math.floor(middle.length / 2)] ^= 1;
const hA = await P.edgeHash(fileA);
t('hash: 64 hex', /^[0-9a-f]{64}$/.test(hA));
t('hash: last MB counts', hA !== await P.edgeHash(fileB));
t('hash: only first and last MB read', hA === await P.edgeHash(new File([middle], 'x')));
const fp = await P.fileFingerprint(fileA);
t('fingerprint: round trip', JSON.stringify(P.parseFingerprint(fp)) === JSON.stringify({ lastModified: 1_700_000_000_000, hash: hA }));
const paused = [
  { uploadId: 'old', fileName: 'Episode 12.mp4', fileSize: fileA.size, fingerprint: P.fingerprintText(1, hA) },
  { uploadId: 'up1', fileName: 'Episode 12.mp4', fileSize: fileA.size, fingerprint: fp },
  { uploadId: 'up2', fileName: 'Other.mp4', fileSize: fileA.size, fingerprint: fp },
];
const meta = { name: fileA.name, size: fileA.size, lastModified: fileA.lastModified };
t('match: same name, size, time and hash', P.matchPicked(paused, meta, hA).upload?.uploadId === 'up1');
t('match: changed content is not glued on', P.matchPicked(paused, meta, await P.edgeHash(fileB)).reason === 'changed');
t('match: other time is not the same file', P.matchPicked(paused, { ...meta, lastModified: 5 }, hA).reason === 'changed');
t('match: unknown name', P.matchPicked(paused, { ...meta, name: 'New.mp4' }, hA).reason === 'none');
t('match: one going already is not matched twice', P.matchPicked(paused, meta, hA, new Set(['up1'])).reason === 'changed');
t('match: older upload without fingerprint never matches', P.matchPicked([{ uploadId: 'x', fileName: meta.name, fileSize: meta.size, fingerprint: null }], meta, hA).upload === null);

console.log(`\n${n - fail} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
