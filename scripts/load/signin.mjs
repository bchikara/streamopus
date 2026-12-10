#!/usr/bin/env node
// Sign-in burst: how many sign-ins a second one API process takes, and what a
// burst does to everybody else's requests. Two phases on the same accounts:
//   quiet   LOAD_BYSTANDERS people open GET /api/auth/me in a loop (no sign-ins)
//   burst   the same people, plus LOAD_SIGNIN_CONCURRENCY sign-ins in flight at once
// The report compares the bystanders' p50/p95 between the two phases and gives
// the sign-in rate (each sign-in is one password hash compare on the API).
//
//   TARGET=http://127.0.0.1:26415 LOAD_ALLOW_LOCAL=1 LOAD_SPOOF_IPS=1 LOAD_VERIFY=mongo \
//   LOAD_MONGO_URI=mongodb://127.0.0.1:27017/<own db> LOAD_RESET_LIMITS_REDIS=redis://127.0.0.1:<p> \
//   LOAD_USERS=60 LOAD_BYSTANDERS=20 LOAD_SIGNIN_CONCURRENCY=8 LOAD_PHASE_SEC=20 node scripts/load/signin.mjs
//
// Sign-in allows 10 tries per mailbox in 15 minutes, so the burst rotates over
// the accounts and the run clears the test stack's own counters before each
// phase (LOAD_RESET_LIMITS_REDIS; every 429 is reported).
import { Api } from './lib/http.mjs';
import { clearRateLimits } from './lib/limits.mjs';
import { allPassed, print, printErr, verdictsFor, writeReport } from './lib/report.mjs';
import { intEnv, outDir, requireTarget, runId, runPhase } from './lib/runner.mjs';
import { summarizeAll } from './lib/stats.mjs';
import { deleteUsers, makeUsers } from './lib/users.mjs';

/** @typedef {import('./lib/stats.mjs').Sample} Sample */
/** @typedef {import('./lib/users.mjs').LoadUser} LoadUser */

const SCRIPT = 'signin';
const target = requireTarget(SCRIPT);
const settings = {
  users: intEnv('LOAD_USERS', 60, { min: 2, max: 2000 }),
  bystanders: intEnv('LOAD_BYSTANDERS', 20, { min: 1, max: 500 }),
  signins: intEnv('LOAD_SIGNIN_CONCURRENCY', 8, { min: 1, max: 200 }),
  phaseSec: intEnv('LOAD_PHASE_SEC', 20, { min: 5 }),
};

/** Starting assumptions: other requests stay under 250 ms at p95 during a burst. */
const TARGETS = [{ label: 'burst:get /api/auth/me', p95Ms: 250, maxErrorRate: 0.01 }];

/**
 * @param {Api} api
 * @param {LoadUser[]} users
 * @param {string} phase
 * @param {boolean} withSignins
 */
async function runPhaseOf(api, users, phase, withSignins) {
  await clearRateLimits();
  const bystanders = runPhase({
    concurrency: settings.bystanders, rampSec: 1, durationSec: settings.phaseSec,
    task: async (w) => {
      const u = users[w % users.length];
      return [(await api.timed(`${phase}:get /api/auth/me`, 'GET', '/api/auth/me', { token: u.token, ip: u.ip })).sample];
    },
  });
  let next = 0;
  const signins = withSignins
    ? runPhase({
      concurrency: settings.signins, rampSec: 0, durationSec: settings.phaseSec,
      task: async () => {
        const u = users[next++ % users.length];
        return [(await api.timed(`${phase}:post /api/auth/signin`, 'POST', '/api/auth/signin', { json: { email: u.email, password: u.password }, ip: u.ip })).sample];
      },
    })
    : Promise.resolve({ samples: [], windowSec: 0 });
  const [b, s] = await Promise.all([bystanders, signins]);
  return { samples: [...b.samples, ...s.samples], windowSec: b.windowSec };
}

async function main() {
  const api = new Api(target, { connections: (settings.bystanders + settings.signins) * 2 });
  const run = runId();
  const startedAt = new Date().toISOString();
  /** @type {Sample[]} */
  const setup = [];
  /** @type {LoadUser[]} */
  let users = [];
  try {
    users = await makeUsers(api, run, settings.users, setup);
    if (users.length < 2) throw new Error('Too few accounts could sign in.');
    print(`${SCRIPT}: ${users.length} accounts ready`);
    const quiet = await runPhaseOf(api, users, 'quiet', false);
    print(`${SCRIPT}: quiet phase done, burst of ${settings.signins} sign-ins at once for ${settings.phaseSec} s`);
    const burst = await runPhaseOf(api, users, 'burst', true);
    const steps = [...summarizeAll(quiet.samples, quiet.windowSec), ...summarizeAll(burst.samples, burst.windowSec)];
    const limited = burst.samples.filter((s) => s.status === 429).length;
    const notes = [`${settings.bystanders} people opening /api/auth/me in a loop; burst adds ${settings.signins} sign-ins in flight. 429 answers in the burst: ${limited}.`];
    await clearRateLimits();
    const cleanup = await deleteUsers(api, users);
    notes.push(`Cleanup: ${cleanup.deleted} accounts deleted, ${cleanup.failed} failed.`);
    const verdicts = verdictsFor(steps, TARGETS);
    writeReport({ script: SCRIPT, target: target.href, startedAt, durationSec: quiet.windowSec + burst.windowSec, settings, steps, targets: TARGETS, verdicts, notes, extra: { setup: summarizeAll(setup, 0) } }, outDir());
    process.exitCode = allPassed(verdicts) ? 0 : 1;
  } catch (error) {
    await clearRateLimits().catch(() => 0);
    const cleanup = await deleteUsers(api, users);
    printErr(`${SCRIPT}: ${error instanceof Error ? error.message : String(error)} (cleanup: ${cleanup.deleted} deleted, ${cleanup.failed} failed)`);
    process.exitCode = 1;
  } finally {
    await api.close();
  }
}

await main();
