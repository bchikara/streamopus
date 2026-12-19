// Read-only views of the job queues and the worker processes, for jobs.mjs.
// Nothing here processes, removes or retries a job: it only reads Bull's records
// (timestamp, processedOn, finishedOn) and samples `ps` for given process ids.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import Queue from 'bull';
import { checkAddress } from './guard.mjs';

/** @typedef {import('./stats.mjs').Sample} Sample */
/** @typedef {{ cpuAvg: number, cpuMax: number, rssMaxMb: number, samples: number }} CpuStats */

const run = promisify(execFile);

/**
 * Opens the queues read-only. LOAD_REDIS_URL must pass the same host guard as TARGET.
 * @param {string} redisUrl
 * @param {string[]} names
 * @returns {Map<string, Queue.Queue>}
 */
export function openQueues(redisUrl, names) {
  const ok = checkAddress(redisUrl, process.env, { name: 'LOAD_REDIS_URL', protocols: ['redis:', 'rediss:'] });
  if (!ok.ok) throw new Error(ok.reason);
  return new Map(names.map((n) => [n, new Queue(n, redisUrl)]));
}

/**
 * Queue wait and processing time of the jobs whose data names one of our ids.
 * @param {Queue.Queue} queue
 * @param {string} label   e.g. 'queue.take-assembly'
 * @param {(data: Record<string, unknown>) => boolean} ours
 * @returns {Promise<Sample[]>}
 */
export async function jobTimings(queue, label, ours) {
  const jobs = await queue.getJobs(['completed', 'failed'], 0, 2000);
  /** @type {Sample[]} */
  const out = [];
  for (const j of jobs) {
    if (!j || !ours(/** @type {Record<string, unknown>} */ (j.data ?? {}))) continue;
    const failed = Boolean(j.failedReason);
    if (j.processedOn) out.push({ label: `${label}.wait`, ok: true, status: 'waited', ms: j.processedOn - j.timestamp });
    if (j.processedOn && j.finishedOn) out.push({ label: `${label}.process`, ok: !failed, status: failed ? 'failed' : 'done', ms: j.finishedOn - j.processedOn });
  }
  return out;
}

/**
 * Samples waiting/active counts every few seconds until stop() is called.
 * @param {Map<string, Queue.Queue>} queues
 * @param {number} everyMs
 */
export function watchBacklog(queues, everyMs = 5000) {
  /** @type {Record<string, { maxWaiting: number, maxActive: number }>} */
  const peak = {};
  const tick = async () => {
    for (const [name, q] of queues) {
      const c = await q.getJobCounts().catch(() => null);
      if (!c) continue;
      const p = peak[name] ?? { maxWaiting: 0, maxActive: 0 };
      peak[name] = { maxWaiting: Math.max(p.maxWaiting, c.waiting), maxActive: Math.max(p.maxActive, c.active) };
    }
  };
  const timer = setInterval(() => { void tick(); }, everyMs);
  return { stop: async () => { clearInterval(timer); await tick(); return peak; } };
}

/**
 * Samples CPU % and memory of the worker processes (only when this runs on the worker host).
 * @param {number[]} pids
 * @param {number} everyMs
 */
export function watchCpu(pids, everyMs = 2000) {
  /** @type {number[]} */
  const cpu = [];
  let rssMax = 0;
  const tick = async () => {
    if (!pids.length) return;
    const { stdout } = await run('ps', ['-o', '%cpu=,rss=', '-p', pids.join(',')]).catch(() => ({ stdout: '' }));
    let total = 0;
    let rss = 0;
    for (const line of stdout.trim().split('\n').filter(Boolean)) {
      const [c, r] = line.trim().split(/\s+/).map(Number);
      total += c || 0;
      rss += r || 0;
    }
    cpu.push(total);
    rssMax = Math.max(rssMax, rss / 1024);
  };
  const timer = setInterval(() => { void tick(); }, everyMs);
  return {
    /** @returns {Promise<CpuStats | null>} */
    stop: async () => {
      clearInterval(timer);
      if (!cpu.length) return null;
      return { cpuAvg: Math.round(cpu.reduce((a, b) => a + b, 0) / cpu.length), cpuMax: Math.round(Math.max(...cpu)), rssMaxMb: Math.round(rssMax), samples: cpu.length };
    },
  };
}

/** @param {Map<string, Queue.Queue>} queues */
export async function closeQueues(queues) {
  await Promise.all([...queues.values()].map((q) => q.close().catch(() => undefined)));
}
