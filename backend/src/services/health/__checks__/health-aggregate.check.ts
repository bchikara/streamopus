// Standalone check for /health/live and /health/ready (services/health/aggregate.ts). Pure: no database, no Redis.
//
//   run (from backend/):  npx tsx src/services/health/__checks__/health-aggregate.check.ts
//
// Asserts: only hard dependencies (database, Redis, storage) fail readiness; a soft one down, a
// queue backlog or a stale worker make it 'degraded' but still 200; backlog is the oldest ready
// job older than the queue's limit; failed jobs in 15 min mark a queue failing; workers go stale
// after three missed runs, show errors until a later success, idle when nothing to do; every queue
// file in src/queues is listed in QUEUE_SPECS and wrapped by monitorQueue; every queue and worker
// this week added is covered.

import fs from 'fs';
import path from 'path';
import { aggregate, queueReport, workerReport, type QueueReading } from '../aggregate';
import { QUEUE_SPECS, WORKER_SPECS } from '../../monitoring/specs';

let n = 0;
let fail = 0;
const t = (name: string, ok: boolean, extra?: unknown): void => {
  n++;
  if (!ok) fail++;
  process.stdout.write(`${ok ? 'ok   ' : 'FAIL '}${name}${extra !== undefined && !ok ? `  ${JSON.stringify(extra)}` : ''}\n`);
};

const now = 1_800_000_000_000;
const MIN = 60_000;
const hardOk = { mongodb: 'ok', redis: 'ok', storage: 'ok' } as const;
const softOk = { livekit: 'ok', transcription: 'ok', translation: 'ok', tts: 'ok' } as const;
const q = (name: string, waitingMin: number | null, waiting = 1): QueueReading => ({
  name, counts: { waiting, active: 0, delayed: 0, failed: 0 }, oldestReadyAt: waitingMin === null ? null : now - waitingMin * MIN,
});
const base = { hard: { ...hardOk }, soft: { ...softOk }, queueSpecs: QUEUE_SPECS, queues: [] as QueueReading[], workers: [], signals: {}, now };

// Readiness: hard vs soft.
t('all fine: ok, status ok', (() => { const r = aggregate(base); return r.ok && r.status === 'ok'; })());
t('database down: not ready (503)', !aggregate({ ...base, hard: { ...hardOk, mongodb: 'error' } }).ok);
t('Redis down: not ready', !aggregate({ ...base, hard: { ...hardOk, redis: 'error' } }).ok);
t('storage down: not ready, status down', aggregate({ ...base, hard: { ...hardOk, storage: 'error' } }).status === 'down');
for (const soft of ['livekit', 'transcription', 'translation', 'tts', 'backups']) {
  const r = aggregate({ ...base, soft: { ...softOk, [soft]: 'error' } });
  t(`${soft} down: still ready, degraded`, r.ok && r.status === 'degraded', r.status);
}

// Queues: backlog and oldest waiting age.
const spec = QUEUE_SPECS['take-assembly'];
t('queue under its limit: ok', queueReport(spec, q('take-assembly', spec.maxWaitMin - 1), 0, now).state === 'ok');
const late = queueReport(spec, q('take-assembly', spec.maxWaitMin + 1, 7), 0, now);
t('oldest ready job past the limit: backlog', late.state === 'backlog', late);
t('oldest waiting age in seconds', late.oldestWaitingSec === (spec.maxWaitMin + 1) * 60, late.oldestWaitingSec);
t('backlog counts waiting jobs', late.waiting === 7);
t('nothing waiting: age null, ok', (() => { const r = queueReport(spec, q('take-assembly', null, 0), 0, now); return r.state === 'ok' && r.oldestWaitingSec === null; })());
t('failed jobs at the threshold: failing', queueReport(spec, q('take-assembly', null, 0), spec.maxFailed15m, now).state === 'failing');
t('Redis read failed: unknown', queueReport(spec, { name: 'take-assembly', counts: null, oldestReadyAt: null }, 0, now).state === 'unknown');
t('queue never loaded in this process: not-loaded', queueReport(spec, undefined, 0, now).state === 'not-loaded');
{
  const r = aggregate({ ...base, queues: [q('clip-render', 60)] });
  t('backlog: still ready, degraded', r.ok && r.status === 'degraded' && r.queues['clip-render'].state === 'backlog');
  const f = aggregate({ ...base, signals: { 'queue-failed:podcast': { last15m: 5, last60m: 5 } } });
  t('failed-job signal reaches the queue report', f.queues.podcast.failed15m === 5 && f.queues.podcast.state === 'not-loaded');
  t('every spec queue appears in the report', Object.keys(QUEUE_SPECS).every((k) => k in r.queues));
}

// Workers.
const every = { label: 'tick', everyMs: MIN };
t('worker ran recently: ok', workerReport(every, { lastRunAt: now - MIN, lastOkAt: now - MIN }, now).state === 'ok');
t('worker missed three runs: stale', workerReport(every, { lastRunAt: now - 4 * MIN, lastOkAt: now - 4 * MIN }, now).state === 'stale');
t('worker last run failed: error with message', (() => { const r = workerReport(every, { lastRunAt: now, lastOkAt: now - 5 * MIN, lastErrorAt: now, lastError: 'boom' }, now); return r.state === 'error' && r.lastError === 'boom'; })());
t('worker recovered after an error: ok', workerReport(every, { lastRunAt: now, lastOkAt: now, lastErrorAt: now - MIN }, now).state === 'ok');
t('worker idle (no streams): idle, not stale', workerReport({ label: 's', everyMs: 3000 }, { idle: true, lastRunAt: now - 10 * MIN }, now).state === 'idle');
t('worker never ran: not-started', workerReport(every, {}, now).state === 'not-started');
t('on-demand worker never used: idle', workerReport({ label: 'm', everyMs: 0 }, {}, now).state === 'idle');
t('stale worker: degraded, still ready', (() => {
  const r = aggregate({ ...base, workers: [{ name: 'upload-watch', spec: every, beat: { lastRunAt: now - 10 * MIN } }] });
  return r.ok && r.status === 'degraded';
})());

// Coverage: every queue file is listed and watched.
const dir = path.join(__dirname, '../../../queues');
const files = fs.readdirSync(dir).filter((f) => f.endsWith('Queue.ts'));
const queueIndex = fs.readFileSync(path.join(dir, 'index.ts'), 'utf8');
for (const f of files) {
  const src = fs.readFileSync(path.join(dir, f), 'utf8');
  const name = /new Queue(?:<[^>]*>)?\(\s*'([^']+)'/.exec(src)?.[1];
  t(`${f}: queue '${name}' has an alert spec`, Boolean(name && QUEUE_SPECS[name]), name);
  t(`${f}: processor wrapped by monitorQueue`, /monitorQueue\(/.test(src) && /\.process\([^)]*watch\(/.test(src));
  // PROCESS_ROLE=api must not run jobs (config/processRole.ts), and the worker entry must load every queue.
  t(`${f}: processor registered through workOn`, /workOn\(\w+\)\.process\(/.test(src));
  t(`${f}: loaded by queues/index.ts`, queueIndex.includes(`'./${f.replace(/\.ts$/, '')}'`));
}
t('no spec without a queue file', Object.keys(QUEUE_SPECS).length === files.length, { specs: Object.keys(QUEUE_SPECS).length, files: files.length });
for (const name of ['take-assembly', 'clip-render', 'quote-video', 'podcast', 'backup-copy', 'media-prepare', 'clip-detection']) {
  t(`queue ${name} covered`, name in QUEUE_SPECS);
}
for (const name of ['invite-reminders', 'upload-watch', 'stream-health', 'meeting-transcription']) {
  t(`worker ${name} covered`, name in WORKER_SPECS);
}

process.stdout.write(`\n${n - fail} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
