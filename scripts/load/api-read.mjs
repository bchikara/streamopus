#!/usr/bin/env node
// Signed-in reads at a steady rate: Library, the session page, transcript, clips
// list and notifications, spread over N throwaway accounts.
//
//   TARGET=https://api.staging.example.net LOAD_VERIFY=outbox LOAD_OUTBOX_DIR=/mnt/outbox \
//   LOAD_USERS=10 LOAD_CONCURRENCY=50 LOAD_RPS=200 LOAD_DURATION_SEC=300 node scripts/load/api-read.mjs
//
// LOAD_SEED_FILE (a small real video or audio file, at most 10 MB) is added to each
// account's show first, so the session page, transcript and clips read real rows;
// without it those reads hit an empty account (still useful, but cheaper than life).
import fs from 'node:fs';
import path from 'node:path';
import { Api, FormData, arr, field, str } from './lib/http.mjs';
import { allPassed, print, printErr, verdictsFor, writeReport } from './lib/report.mjs';
import { intEnv, outDir, pool, requireTarget, runId, runPhase, strEnv } from './lib/runner.mjs';
import { summarizeAll } from './lib/stats.mjs';
import { deleteUsers, makeSession, makeShow, makeUsers } from './lib/users.mjs';

/** @typedef {import('./lib/stats.mjs').Sample} Sample */
/** @typedef {import('./lib/users.mjs').LoadUser} LoadUser */
/** @typedef {{ user: LoadUser, sessionId: string, recordingId: string, libraryKey: string }} Seat */

const SCRIPT = 'api-read';
const target = requireTarget(SCRIPT);
const settings = {
  users: intEnv('LOAD_USERS', 10, { min: 1, max: 200 }),
  concurrency: intEnv('LOAD_CONCURRENCY', 50, { min: 1, max: 2000 }),
  rps: intEnv('LOAD_RPS', 200),
  rampSec: intEnv('LOAD_RAMP_SEC', 30),
  durationSec: intEnv('LOAD_DURATION_SEC', 300, { min: 5 }),
  seedFile: strEnv('LOAD_SEED_FILE'),
};

/** Starting assumptions (docs/LOAD_AND_COST.md): every read p95 < 300 ms, under 1% errors, the whole mix near the asked rate. */
const TARGETS = [
  { label: '*', p95Ms: 300, maxErrorRate: 0.01 },
  { label: 'read.library', minCount: 1 },
];

/**
 * Adds the seed file to the user's show so reads have something real to load.
 * @param {Api} api
 * @param {LoadUser} u
 * @param {string} showId
 * @param {Sample[]} setup
 */
async function seed(api, u, showId, setup) {
  if (!settings.seedFile) return '';
  const form = new FormData();
  form.set('projectId', showId);
  form.set('file', new Blob([fs.readFileSync(settings.seedFile)]), path.basename(settings.seedFile));
  const { sample, answer } = await api.timed('setup.seed-upload', 'POST', '/api/upload', { token: u.token, form });
  setup.push(sample);
  return str(field(answer?.body, 'recordingId'));
}

/**
 * @param {Api} api
 * @param {LoadUser[]} users
 * @param {string} run
 * @param {Sample[]} setup
 * @returns {Promise<Seat[]>}
 */
async function prepare(api, users, run, setup) {
  return pool(users, 4, async (u) => {
    const showId = await makeShow(api, u, `Load ${run}`, setup);
    const sessionId = await makeSession(api, u, `Load ${run}`, setup);
    const recordingId = showId ? await seed(api, u, showId, setup) : '';
    const lib = await api.call('GET', '/api/library', { token: u.token });
    const items = arr(field(lib.body, 'items'));
    return { user: u, sessionId, recordingId, libraryKey: str(field(items[0], 'key')) || (recordingId ? `rec-${recordingId}` : '') };
  });
}

/**
 * One iteration: the reads a person makes opening the Library and one session.
 * @param {Api} api
 * @param {Seat} s
 * @returns {Promise<Sample[]>}
 */
async function readMix(api, s) {
  const t = s.user.token;
  /** @type {Array<[string, string]>} */
  const calls = [
    ['read.library', '/api/library'],
    ['read.notifications', '/api/notifications'],
    s.libraryKey ? ['read.session-page', `/api/library/${encodeURIComponent(s.libraryKey)}`] : ['read.session', `/api/sessions/${s.sessionId}`],
  ];
  if (s.recordingId) {
    calls.push(['read.transcript', `/api/recordings/${s.recordingId}/transcript`]);
    calls.push(['read.clips', `/api/clips?recordingId=${s.recordingId}`]);
  } else {
    calls.push(['read.clips', '/api/clips']);
  }
  /** @type {Sample[]} */
  const out = [];
  for (const [label, p] of calls) out.push((await api.timed(label, 'GET', p, { token: t })).sample);
  return out;
}

async function main() {
  const api = new Api(target, { connections: settings.concurrency, insecureTls: strEnv('LOAD_INSECURE_TLS') === '1' });
  const run = runId();
  const startedAt = new Date().toISOString();
  /** @type {Sample[]} */
  const setup = [];
  /** @type {LoadUser[]} */
  let users = [];
  const notes = [];
  try {
    users = await makeUsers(api, run, settings.users, setup);
    if (!users.length) throw new Error('No account could sign in; see the setup steps in the report.');
    const seats = await prepare(api, users, run, setup);
    print(`${SCRIPT}: ${seats.length} accounts ready, running ${settings.durationSec} s at up to ${settings.rps || 'max'} req/s`);
    // Each iteration makes several calls, so pacing is per iteration.
    const perIteration = settings.seedFile ? 5 : 4;
    const phase = await runPhase({
      concurrency: settings.concurrency, rampSec: settings.rampSec, durationSec: settings.durationSec,
      rps: settings.rps ? settings.rps / perIteration : 0,
      task: (w, i) => readMix(api, seats[(w + i) % seats.length]),
    });
    const steps = [...summarizeAll(setup, 0).map((s) => ({ ...s, rps: 0 })), ...summarizeAll(phase.samples, phase.windowSec)];
    const all = summarizeAll(phase.samples.map((s) => ({ ...s, label: 'read.all' })), phase.windowSec);
    steps.push(...all);
    if (!settings.seedFile) notes.push('No LOAD_SEED_FILE: transcript reads skipped and the session page read is the session row only.');
    const targets = [...TARGETS, ...(settings.rps ? [{ label: 'read.all', minRps: Math.round(settings.rps * 0.9) }] : [])];
    const verdicts = verdictsFor(steps.filter((s) => !s.label.startsWith('setup.') && !s.label.startsWith('auth.')), targets);
    const cleanup = await deleteUsers(api, users);
    notes.push(`Cleanup: ${cleanup.deleted} accounts deleted, ${cleanup.failed} failed.`);
    writeReport({ script: SCRIPT, target: target.href, startedAt, durationSec: phase.windowSec, settings, steps, targets, verdicts, notes }, outDir());
    process.exitCode = allPassed(verdicts) ? 0 : 1;
  } catch (error) {
    const cleanup = await deleteUsers(api, users);
    printErr(`${SCRIPT}: ${error instanceof Error ? error.message : String(error)} (cleanup: ${cleanup.deleted} deleted, ${cleanup.failed} failed)`);
    process.exitCode = 1;
  } finally {
    await api.close();
  }
}

await main();
