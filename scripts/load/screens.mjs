#!/usr/bin/env node
// Signed-in screen loads at rising concurrency: Today, Library, Setups and
// Publish, each fetched the way the app fetches it (its calls in parallel),
// by N simulated people with think time between screens. Each account gets a
// "busy creator" worth of rows first (lib/seed.mjs, LOAD_MONGO_URI).
//
//   TARGET=http://127.0.0.1:18571 LOAD_ALLOW_LOCAL=1 LOAD_SPOOF_IPS=1 LOAD_VERIFY=mongo \
//   LOAD_MONGO_URI=mongodb://127.0.0.1:27017/cue-load LOAD_USERS=500 LOAD_LEVELS=50,200,500 \
//   LOAD_LEVEL_SEC=30 LOAD_API_PIDS=1234 node scripts/load/screens.mjs
//
// Each level is a closed loop: a person loads a screen, waits LOAD_THINK_MS
// (half to one and a half times), loads the next. People share accounts when
// a level asks for more people than there are accounts.
import fs from 'node:fs';
import path from 'node:path';
import { Api } from './lib/http.mjs';
import { watchCpu } from './lib/queues.mjs';
import { allPassed, print, printErr, verdictsFor, writeReport } from './lib/report.mjs';
import { intEnv, now, outDir, pool, requireTarget, runId, runPhase, sleep, strEnv } from './lib/runner.mjs';
import { openSeedDb, seedAccount, seedShape } from './lib/seed.mjs';
import { summarizeAll } from './lib/stats.mjs';
import { deleteUsers, makeShow, makeUsers } from './lib/users.mjs';

/** @typedef {import('./lib/stats.mjs').Sample} Sample */
/** @typedef {import('./lib/stats.mjs').Summary} Summary */
/** @typedef {import('./lib/users.mjs').LoadUser} LoadUser */

const SCRIPT = 'screens';
const target = requireTarget(SCRIPT);
const settings = {
  users: intEnv('LOAD_USERS', 50, { min: 1, max: 2000 }),
  levels: strEnv('LOAD_LEVELS', '50,200,500'),
  levelSec: intEnv('LOAD_LEVEL_SEC', 30, { min: 5 }),
  rampSec: intEnv('LOAD_RAMP_SEC', 5),
  thinkMs: intEnv('LOAD_THINK_MS', 1000),
  seed: strEnv('LOAD_SEED', '1') === '1',
  keepUsers: strEnv('LOAD_KEEP_USERS') === '1',
};
const apiPids = strEnv('LOAD_API_PIDS').split(',').map(Number).filter((n) => n > 0);

/** What each screen asks the API for when it opens (frontend components/tape/*). */
const SCREENS = {
  today: ['/api/projects', '/api/sessions/presence', '/api/upload/in-flight', '/api/clips?status=suggested&limit=200'],
  library: ['/api/library', '/api/projects'],
  setups: ['/api/setups', '/api/templates', '/api/brands'],
  publish: ['/api/social/posts', '/api/social/accounts', '/api/social/platforms', '/api/social/publisher', '/api/social/schedule'],
};
const NAMES = /** @type {Array<keyof typeof SCREENS>} */ (Object.keys(SCREENS));

/** Starting assumptions: a screen is ready within 500 ms at p95, every call under 1% errors. */
const TARGETS = [
  ...NAMES.map((n) => ({ label: `screen.${n}`, p95Ms: 500, maxErrorRate: 0.01 })),
];

/**
 * One screen open: its calls at once; the screen is ready when the slowest answered.
 * @param {Api} api
 * @param {LoadUser} u
 * @param {keyof typeof SCREENS} name
 * @param {string} level
 * @returns {Promise<Sample[]>}
 */
async function openScreen(api, u, name, level) {
  const t0 = now();
  const calls = await Promise.all(SCREENS[name].map((p) => api.timed(`${level}:get ${p.split('?')[0]}`, 'GET', p, { token: u.token, ip: u.ip })));
  const ok = calls.every((c) => c.sample.ok);
  const statuses = calls.map((c) => c.sample.status).filter((s) => s !== 200);
  return [...calls.map((c) => c.sample), { label: `${level}:screen.${name}`, ok, status: ok ? 200 : String(statuses[0]), ms: now() - t0 }];
}

/**
 * @param {Api} api
 * @param {LoadUser[]} users
 * @param {Sample[]} setup
 */
async function prepare(api, users, setup) {
  if (!settings.seed) return null;
  const { client, db, ObjectId } = await openSeedDb();
  const shape = seedShape();
  /** @type {Record<string, number>} */
  const totals = {};
  try {
    await pool(users, 8, async (u) => {
      const showId = await makeShow(api, u, 'Load show 1', setup);
      if (!showId) return;
      const made = await seedAccount(db, ObjectId, u, showId, shape);
      for (const [k, v] of Object.entries(made)) totals[k] = (totals[k] ?? 0) + v;
    });
  } finally {
    await client.close();
  }
  return totals;
}

/**
 * One level: `people` simulated people for levelSec.
 * @param {Api} api
 * @param {LoadUser[]} users
 * @param {number} people
 */
async function runLevel(api, users, people) {
  const level = `c${people}`;
  const cpu = watchCpu(apiPids, 1000);
  const phase = await runPhase({
    concurrency: people, rampSec: settings.rampSec, durationSec: settings.levelSec,
    task: async (w, i) => {
      const out = await openScreen(api, users[w % users.length], NAMES[(w + i) % NAMES.length], level);
      await sleep(settings.thinkMs * (0.5 + Math.random()));
      return out;
    },
  });
  const apiCpu = await cpu.stop();
  return { level, samples: phase.samples, windowSec: phase.windowSec, apiCpu };
}

/**
 * Per-level summaries with the level prefix kept, plus the targets for that level.
 * @param {Array<Awaited<ReturnType<typeof runLevel>>>} runs
 */
function summaries(runs) {
  /** @type {Summary[]} */
  const steps = [];
  /** @type {Array<{ label: string, p95Ms?: number, maxErrorRate?: number }>} */
  const targets = [];
  for (const r of runs) {
    steps.push(...summarizeAll(r.samples, r.windowSec));
    steps.push(...summarizeAll(r.samples.filter((s) => !s.label.includes('screen.')).map((s) => ({ ...s, label: `${r.level}:all-calls` })), r.windowSec));
    for (const t of TARGETS) targets.push({ ...t, label: `${r.level}:${t.label}` });
  }
  return { steps, targets };
}

async function main() {
  const levels = settings.levels.split(',').map(Number).filter((n) => n > 0);
  const api = new Api(target, { connections: Math.max(...levels, 8) * 2, insecureTls: strEnv('LOAD_INSECURE_TLS') === '1' });
  const run = runId();
  const startedAt = new Date().toISOString();
  /** @type {Sample[]} */
  const setup = [];
  /** @type {LoadUser[]} */
  let users = [];
  try {
    users = await makeUsers(api, run, settings.users, setup);
    if (!users.length) throw new Error('No account could sign in; see the setup steps in docs/LOAD_AND_COST.md.');
    const seeded = await prepare(api, users, setup);
    print(`${SCRIPT}: ${users.length} accounts ready${seeded ? `, seeded ${JSON.stringify(seeded)}` : ''}`);
    const runs = [];
    for (const people of levels) {
      print(`${SCRIPT}: ${people} people for ${settings.levelSec} s`);
      runs.push(await runLevel(api, users, people));
    }
    const { steps, targets } = summaries(runs);
    const verdicts = verdictsFor(steps, targets);
    const notes = [`Think time ${settings.thinkMs} ms (x0.5 to x1.5) between screens. ${users.length} accounts shared by the people of each level.`];
    if (!settings.keepUsers) {
      const cleanup = await deleteUsers(api, users);
      notes.push(`Cleanup: ${cleanup.deleted} accounts deleted, ${cleanup.failed} failed.`);
    } else {
      // Kept for a second run (before and after a change): LOAD_USERS_FILE=<this file> LOAD_SEED=0.
      const file = path.join(outDir(), `${SCRIPT}-users-${run}.json`);
      fs.mkdirSync(outDir(), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(users.filter((u) => u.mine).map((u) => ({ email: u.email, password: u.password }))));
      notes.push(`Accounts kept (LOAD_KEEP_USERS=1) in ${file}; delete them or drop the test database afterwards.`);
    }
    const extra = { seeded, apiCpu: Object.fromEntries(runs.map((r) => [r.level, r.apiCpu])), setup: summarizeAll(setup, 0) };
    writeReport({ script: SCRIPT, target: target.href, startedAt, durationSec: runs.reduce((n, r) => n + r.windowSec, 0), settings, steps, targets, verdicts, notes, extra }, outDir());
    process.exitCode = allPassed(verdicts) ? 0 : 1;
  } catch (error) {
    const cleanup = settings.keepUsers ? { deleted: 0, failed: 0 } : await deleteUsers(api, users);
    printErr(`${SCRIPT}: ${error instanceof Error ? error.message : String(error)} (cleanup: ${cleanup.deleted} deleted, ${cleanup.failed} failed)`);
    process.exitCode = 1;
  } finally {
    await api.close();
  }
}

await main();
