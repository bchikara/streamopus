#!/usr/bin/env node
// The public, signed-out surfaces: review links, overlay feed, podcast feed,
// webinar watch page and heartbeat, certificate verify. Each is pushed past its
// rate limit to confirm the limit engages (429) and nothing breaks (no 5xx, the
// API still answers /health/live afterwards).
//
//   TARGET=https://api.staging.example.net node scripts/load/public.mjs
//
// Real links make the reads realistic (otherwise random ones are used: the
// limiters run before the lookup, so a 404 path still proves the limit):
//   LOAD_REVIEW_TOKEN, LOAD_OVERLAY_TOKEN, LOAD_PODCAST_SLUG, LOAD_WATCH_TOKEN, LOAD_CERT_CODE
// No accounts are made. Note: this uses up the limits for this machine's address
// on staging for 15-60 minutes.
import crypto from 'node:crypto';
import { Api } from './lib/http.mjs';
import { allPassed, print, verdictsFor, writeReport } from './lib/report.mjs';
import { intEnv, now, outDir, pool, requireTarget, strEnv } from './lib/runner.mjs';
import { summarizeAll } from './lib/stats.mjs';

/** @typedef {import('./lib/stats.mjs').Sample} Sample */
/** @typedef {import('./lib/stats.mjs').Target} Target */
/**
 * @typedef {object} Surface
 * @property {string} label
 * @property {string} method
 * @property {string} path
 * @property {number} limit     the limit in middleware/rateLimit.ts for one address (0 = none)
 * @property {unknown} [json]
 */

const SCRIPT = 'public';
const target = requireTarget(SCRIPT);
const settings = {
  concurrency: intEnv('LOAD_CONCURRENCY', 10, { min: 1, max: 200 }),
  overshoot: intEnv('LOAD_OVERSHOOT_PCT', 30, { min: 5, max: 500 }),
  unlimitedCount: intEnv('LOAD_UNLIMITED_COUNT', 300, { min: 10 }),
};

/** @param {string} name @param {string} fallback */
const tokenOr = (name, fallback) => encodeURIComponent(strEnv(name, fallback));
const rnd = () => crypto.randomBytes(16).toString('hex');

/** Limits as set in backend/src/middleware/rateLimit.ts (per address, 15 min unless noted). */
const SURFACES = /** @type {Surface[]} */ ([
  { label: 'review.read', method: 'GET', path: `/api/review/${tokenOr('LOAD_REVIEW_TOKEN', rnd())}`, limit: 300 },
  { label: 'overlay.read', method: 'GET', path: `/api/overlay/${tokenOr('LOAD_OVERLAY_TOKEN', rnd())}`, limit: 120 },
  { label: 'podcast.feed', method: 'GET', path: `/api/pod/${tokenOr('LOAD_PODCAST_SLUG', `load-${rnd().slice(0, 8)}`)}/feed.xml`, limit: 0 },
  { label: 'webinar.watch', method: 'GET', path: `/api/webinars/watch/${tokenOr('LOAD_WATCH_TOKEN', rnd())}`, limit: 300 },
  { label: 'webinar.heartbeat', method: 'POST', path: `/api/webinars/watch/${tokenOr('LOAD_WATCH_TOKEN', rnd())}/heartbeat`, limit: 90, json: { kind: 'live' } },
  { label: 'certificate.verify', method: 'GET', path: `/api/webinars/certificates/${tokenOr('LOAD_CERT_CODE', 'CUE-LOAD-TEST-0000')}`, limit: 120 },
]);

/** Answers that mean "handled": found, not found, gone, refused by the limiter. 5xx and dropped connections are failures. */
const HANDLED = [200, 204, 301, 302, 304, 400, 401, 403, 404, 410, 422, 429];

/**
 * @param {Surface} s
 * @returns {Target[]}
 */
function targetsFor(s) {
  /** @type {Target} */
  const t = { label: s.label, p95Ms: 300, maxErrorRate: 0 };
  return [s.limit ? { ...t, expectStatus: '429' } : t];
}

/**
 * Sends enough requests to pass the limit (or a fixed count where there is none).
 * @param {Api} api
 * @param {Surface} s
 * @returns {Promise<Sample[]>}
 */
async function hammer(api, s) {
  const count = s.limit ? Math.ceil(s.limit * (1 + settings.overshoot / 100)) + 10 : settings.unlimitedCount;
  const results = await pool(Array.from({ length: count }, (_, i) => i), settings.concurrency,
    async () => (await api.timed(s.label, s.method, s.path, { json: s.json, okStatus: HANDLED, raw: true })).sample);
  const first429 = results.findIndex((r) => r.status === 429);
  print(`${SCRIPT}: ${s.label} ${count} requests, first 429 at #${first429 < 0 ? 'never' : first429 + 1}${s.limit ? ` (limit ${s.limit})` : ' (no limit configured)'}`);
  return results;
}

async function main() {
  const api = new Api(target, { connections: settings.concurrency, insecureTls: strEnv('LOAD_INSECURE_TLS') === '1' });
  const startedAt = new Date().toISOString();
  const t0 = now();
  /** @type {Sample[]} */
  const samples = [];
  try {
    for (const s of SURFACES) samples.push(...(await hammer(api, s)));
    samples.push((await api.timed('health.after', 'GET', '/health/live', { okStatus: [200] })).sample);
  } finally {
    await api.close();
  }
  const windowSec = Math.round((now() - t0) / 1000);
  const steps = summarizeAll(samples, windowSec);
  const targets = [...SURFACES.flatMap(targetsFor), { label: 'health.after', maxErrorRate: 0 }];
  const verdicts = verdictsFor(steps, targets);
  const notes = [
    'Errors here are 5xx or dropped connections only; 404/410/429 count as handled.',
    'podcast.feed has no rate limiter (middleware/rateLimit.ts has none for /api/pod): checked for latency and no 5xx only. Podcast apps poll it; cache it at the edge before launch.',
    'Limits are per address: behind a load balancer the API needs TRUST_PROXY=1, or every visitor shares one bucket.',
  ];
  writeReport({ script: SCRIPT, target: target.href, startedAt, durationSec: windowSec, settings, steps, targets, verdicts, notes }, outDir());
  process.exitCode = allPassed(verdicts) ? 0 : 1;
}

await main();
