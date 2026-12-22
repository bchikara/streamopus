#!/usr/bin/env node
// Many people in one edit (tracker collab-coedit-load-test). For each team size
// in LOAD_EDITOR_STEPS, a fresh edit of one seeded take is opened by that many
// signed-in editors over the real API and edit room (no browsers), who then do
// what the editor does, all at once, for LOAD_STEP_SEC:
//   - presence: playheads move (one `edit:presence` every LOAD_PRESENCE_MS, the
//     editor's SEND_MS while playing), selections every few seconds;
//   - cuts: every LOAD_SAVE_MS (+-50%) each editor cuts its own one-second
//     stretch and saves (PUT /api/edits/:id with the rev it holds); a 409 is
//     merged onto the stored edit with the editor's own merge
//     (frontend lib/edit/merge.ts, bundled) and saved again, as useAutosave does;
//     after someone else's `edit:saved` an idle editor reads the document again;
//   - word fixes: every LOAD_WORD_MS one editor corrects a transcript word;
//   - reconnects: every LOAD_RECONNECT_MS one editor drops and comes back with
//     `since`, and must get the saves it missed.
// Then the stored edit must contain every cut that was saved (and nothing else
// cut). Measured: join, save (with merge retries), conflicts, fan-out latency of
// presence / edit:saved / edit:words (sent -> each other editor saw it, one clock),
// delivery ratio, errors, and server CPU / memory (LOAD_PIDS "api:<pid>,mongo:<pid>").
//
//   TARGET=http://127.0.0.1:<port> LOAD_ALLOW_LOCAL=1 LOAD_SPOOF_IPS=1 LOAD_VERIFY=mongo \
//   LOAD_MONGO_URI=mongodb://127.0.0.1:<port>/<db> LOAD_EDITOR_STEPS=5,10,20,50 \
//   LOAD_STEP_SEC=30 LOAD_PIDS=api:<pid> node scripts/load/coedit.mjs
//
// The team, show, take and transcript are written straight into the test
// database (lib/coedit.mjs seedTeam); accounts go through sign-up and are deleted.
import os from 'node:os';
import { field, Api, str } from './lib/http.mjs';
import { allPassed, print, printErr, writeReport } from './lib/report.mjs';
import { intEnv, now, outDir, pool, requireTarget, runId, sleep, strEnv, timed } from './lib/runner.mjs';
import { summarizeAll } from './lib/stats.mjs';
import { verdictsFor } from './lib/report.mjs';
import { openSocket, once } from './lib/studio.mjs';
import { deleteUsers, makeUsers } from './lib/users.mjs';
import { checkCuts, cutOut, loadMerge, seedTeam, slotRange, watchProcesses } from './lib/coedit.mjs';

/** @typedef {import('./lib/stats.mjs').Sample} Sample */
/** @typedef {import('./lib/coedit.mjs').Doc} Doc */
/** @typedef {import('./lib/coedit.mjs').Range} Range */
/** @typedef {import('socket.io-client').Socket} Socket */
/** @typedef {import('./lib/users.mjs').LoadUser} LoadUser */

const SCRIPT = 'coedit';
/** Corrections so far to the one seeded take, carried across steps so each fix names the word as it now is. */
const TAKE_WORDS = { next: 0, now: /** @type {Map<number, string>} */ (new Map()) };
const target = requireTarget(SCRIPT);
const settings = {
  steps: strEnv('LOAD_EDITOR_STEPS', '5,10,20,50'),
  stepSec: intEnv('LOAD_STEP_SEC', 30, { min: 5 }),
  presenceMs: intEnv('LOAD_PRESENCE_MS', 250, { min: 50 }),
  saveMs: intEnv('LOAD_SAVE_MS', 3000, { min: 200 }),
  wordMs: intEnv('LOAD_WORD_MS', 5000, { min: 200 }),
  reconnectMs: intEnv('LOAD_RECONNECT_MS', 10000, { min: 500 }),
  // The editor merges and saves again up to 6 times in a row, then stops and asks (useAutosave MAX_REBASES).
  maxRetries: intEnv('LOAD_SAVE_RETRIES', 7, { min: 1 }),
  probeMs: intEnv('LOAD_PROBE_MS', 250, { min: 50 }),
  warmupSec: intEnv('LOAD_WARMUP_SEC', 10),
  lagMs: intEnv('LOAD_LAG_MS', 250),
};

/**
 * @typedef {object} Editor
 * @property {number} i
 * @property {LoadUser} user
 * @property {Socket | null} socket
 * @property {string} cid
 * @property {boolean} canEdit
 * @property {number} rev
 * @property {Doc} base the stored document this editor last loaded
 * @property {boolean} saving
 * @property {number} seq
 */

/**
 * @typedef {object} Run
 * @property {string} editId
 * @property {string} recordingId
 * @property {string} label
 * @property {Api} api
 * @property {import('./lib/coedit.mjs').MergeModule} M
 * @property {Sample[]} samples
 * @property {Map<string, number>} presenceSent  `${cid}|${at}` -> sent time
 * @property {number} presenceWant  deliveries expected (sends x others in the room)
 * @property {number} presenceGot
 * @property {Map<number, number>} savedAt  rev -> time the saving PUT was sent
 * @property {Array<{ rev: number, t: number }>} savedSeen
 * @property {Map<number, number>} wordsAt
 * @property {Array<{ rev: number, t: number }>} wordsSeen
 * @property {Range[]} cuts every cut stored
 * @property {{ conflicts: number, merges: number, mergeConflicts: number, gaveUp: number, missedIncomplete: number, errors: Record<string, number> }} count
 * @property {number} slot
 * @property {{ next: number, now: Map<number, string> }} words the take's words as corrected so far (shared by every step: one take)
 * @property {boolean} running
 * @property {number} endAt when the step's work stops (runner clock)
 */

/** @param {Run} run @param {string} what */
const err = (run, what) => { run.count.errors[what] = (run.count.errors[what] ?? 0) + 1; };

/**
 * Opens the editor's socket and joins the edit; wires the room events into the run's counters.
 * @param {Run} run
 * @param {Editor} ed
 * @param {number} [since]
 */
async function connect(run, ed, since) {
  const socket = openSocket(target, { token: ed.user.token }, ed.user.ip);
  ed.socket = socket;
  socket.on('connect_error', (e) => err(run, `connect_error (${e.message.slice(0, 40)})`));
  await once(socket, 'connect', 'connect_error');
  socket.on('edit:presence', (/** @type {unknown} */ d) => {
    const peer = field(d, 'peer');
    const sent = run.presenceSent.get(`${str(field(peer, 'cid'))}|${field(peer, 'at')}`);
    if (sent === undefined) return;
    run.presenceGot++;
    run.samples.push({ label: `${run.label}:presence.fanout`, ok: true, status: 'seen', ms: now() - sent });
  });
  socket.on('edit:saved', (/** @type {unknown} */ d) => {
    const rev = Number(field(d, 'rev'));
    run.savedSeen.push({ rev, t: now() });
    if (run.running && !ed.saving && rev > ed.rev) void pull(run, ed);
  });
  socket.on('edit:words', (/** @type {unknown} */ d) => { run.wordsSeen.push({ rev: Number(field(d, 'rev')), t: now() }); });
  socket.on('edit:gone', () => err(run, 'edit:gone'));
  const t0 = now();
  /** @type {Record<string, unknown>} */
  const ack = await new Promise((resolve) => socket.emit('edit:join', { editId: run.editId, ...(since !== undefined ? { since } : {}) }, resolve));
  const ok = ack?.ok === true;
  run.samples.push({ label: `${run.label}:${since === undefined ? 'join' : 'rejoin'}`, ok, status: ok ? 'joined' : 'refused', ms: now() - t0 });
  if (!ok) { err(run, 'join refused'); return ack; }
  ed.cid = str(ack.me);
  ed.canEdit = ack.canEdit === true;
  if (since !== undefined && ack.complete === false && Number(ack.rev) - since <= 30) run.count.missedIncomplete++;
  return ack;
}

/** An idle editor told of someone else's save reads the document (useEditDoc pull). @param {Run} run @param {Editor} ed */
async function pull(run, ed) {
  ed.saving = true;
  const r = await run.api.timed(`${run.label}:pull`, 'GET', `/api/edits/${run.editId}/doc`, { token: ed.user.token, ip: ed.user.ip });
  run.samples.push(r.sample);
  const edit = field(r.answer?.body, 'edit');
  if (r.sample.ok && Number(field(edit, 'rev')) > ed.rev) { ed.rev = Number(field(edit, 'rev')); ed.base = /** @type {Doc} */ (field(edit, 'doc')); }
  ed.saving = false;
}

/**
 * One cut and its save, merging on every 409 until it is stored or retries run out.
 * @param {Run} run
 * @param {Editor} ed
 */
async function saveCut(run, ed) {
  if (ed.saving || !ed.canEdit) return;
  ed.saving = true;
  const cut = slotRange(run.slot++);
  let base = ed.base, rev = ed.rev;
  let mine = cutOut(base, cut, `${ed.i}s${run.slot}`);
  const t0 = now();
  for (let tries = 0; tries < settings.maxRetries; tries++) {
    const sentAt = now();
    const r = await run.api.timed(`${run.label}:put`, 'PUT', `/api/edits/${run.editId}`, { token: ed.user.token, ip: ed.user.ip, json: { doc: mine, rev, saveId: `ld${ed.i}x${ed.seq++}` }, okStatus: [200, 409] });
    run.samples.push(r.sample);
    const body = r.answer?.body;
    if (r.answer?.status === 200) {
      ed.rev = Number(field(body, 'rev'));
      ed.base = /** @type {Doc} */ (field(body, 'doc'));
      run.savedAt.set(ed.rev, sentAt);
      run.cuts.push(cut);
      run.samples.push({ label: `${run.label}:save`, ok: true, status: tries ? `merged${Math.min(tries, 3)}` : 'first', ms: now() - t0 });
      ed.saving = false;
      return;
    }
    if (r.answer?.status !== 409) { err(run, `save ${r.sample.status}`); break; }
    run.count.conflicts++;
    const stored = field(body, 'edit');
    const theirs = /** @type {Doc} */ (field(stored, 'doc'));
    const m = run.M.merge3(base, theirs, mine);
    run.count.merges++;
    if (m.conflicts.length) run.count.mergeConflicts++;
    base = theirs; rev = Number(field(stored, 'rev')); mine = m.doc;
    ed.base = base; ed.rev = rev;
  }
  run.count.gaveUp++;
  run.samples.push({ label: `${run.label}:save`, ok: false, status: 'gave-up', ms: now() - t0 });
  ed.saving = false;
}

/** One presence message with a playhead no one else sends (so the receivers can time it). @param {Run} run @param {Editor} ed @param {number} others */
function sendPresence(run, ed, others) {
  if (!ed.socket?.connected || !ed.cid) return;
  ed.seq++;
  const at = Math.round((ed.seq % 80000) * 1000 + ed.i) / 1000;
  /** @type {Record<string, unknown>} */
  const p = { editId: run.editId, at, doing: 'cuts' };
  if (ed.seq % 12 === 0) { p.from = Math.max(0, at - 2); p.to = at; }
  run.presenceSent.set(`${ed.cid}|${at}`, now());
  run.presenceWant += others;
  ed.socket.emit('edit:presence', p);
}

/** One word correction by a random editor. @param {Run} run @param {Editor[]} eds */
async function fixWord(run, eds) {
  const ed = eds[Math.floor(Math.random() * eds.length)];
  const i = run.words.next++;
  const from = run.words.now.get(i) ?? `w${i}`;
  const to = `${from}x`;
  const t0 = now();
  const r = await run.api.timed(`${run.label}:word`, 'PATCH', `/api/recordings/${run.recordingId}/transcript/words`, { token: ed.user.token, ip: ed.user.ip, json: { changes: [{ i, from, to }] } });
  run.samples.push(r.sample);
  if (!r.sample.ok) { err(run, `word ${r.sample.status}`); return; }
  run.words.now.set(i, to);
  run.wordsAt.set(Number(field(r.answer?.body, 'rev')), t0);
}

/** A random editor drops and comes back with the revision it last saw. @param {Run} run @param {Editor[]} eds */
async function reconnect(run, eds) {
  const ed = eds[Math.floor(Math.random() * eds.length)];
  if (ed.saving) return;
  ed.socket?.disconnect();
  ed.cid = '';
  await sleep(500);
  const since = ed.rev;
  const ack = await connect(run, ed, since).catch(() => { err(run, 'rejoin failed'); return null; });
  const missed = field(ack, 'missed');
  if (Array.isArray(missed) && missed.length) { const last = Number(field(missed[missed.length - 1], 'rev')); if (last > ed.rev) await pull(run, ed); }
}

/**
 * Runs `fn` every `ms` (+- half, so editors do not move in lockstep) until the run stops.
 * @param {Run} run
 * @param {number} ms
 * @param {() => Promise<void> | void} fn
 * @param {boolean} [jitter]
 */
async function every(run, ms, fn, jitter = true) {
  // Never waits past the end of the step (an action rarer than the step must not hold it open).
  const nap = (/** @type {number} */ t) => sleep(Math.max(0, Math.min(t, run.endAt - now())));
  await nap(Math.random() * ms);
  while (run.running && now() < run.endAt) {
    const t0 = now();
    await Promise.resolve(fn()).catch(() => err(run, 'action threw'));
    await nap((jitter ? ms * (0.5 + Math.random()) : ms) - (now() - t0));
  }
}

/** Fan-out samples from the send times and every receipt. @param {Run} run @param {string} name @param {Map<number, number>} at @param {Array<{ rev: number, t: number }>} seen */
function fanout(run, name, at, seen) {
  for (const s of seen) { const t = at.get(s.rev); if (t !== undefined) run.samples.push({ label: `${run.label}:${name}.fanout`, ok: true, status: 'seen', ms: s.t - t }); }
}

/**
 * One team size: fresh edit, everyone joins, everyone works for stepSec, then the stored edit is checked.
 * @param {Api} api
 * @param {import('./lib/coedit.mjs').Seeded} seed
 * @param {LoadUser[]} users
 * @param {import('./lib/coedit.mjs').MergeModule} M
 * @param {string} [label]
 */
async function runStep(api, seed, users, M, label = `n${users.length}`) {
  /** @type {Run} */
  const run = {
    editId: await seed.newEdit(), recordingId: seed.recordingId, label, api, M, samples: [], presenceSent: new Map(), presenceWant: 0, presenceGot: 0,
    savedAt: new Map(), savedSeen: [], wordsAt: new Map(), wordsSeen: [], cuts: [], slot: 0, words: TAKE_WORDS, running: true, endAt: Infinity,
    count: { conflicts: 0, merges: 0, mergeConflicts: 0, gaveUp: 0, missedIncomplete: 0, errors: {} },
  };
  /** @type {Editor[]} */
  const eds = users.map((user, i) => ({ i, user, socket: null, cid: '', canEdit: false, rev: 1, base: /** @type {Doc} */ (/** @type {unknown} */ (null)), saving: false, seq: 0 }));
  const { baseDoc } = await import('./lib/coedit.mjs');
  for (const ed of eds) ed.base = baseDoc();
  await pool(eds, 10, (ed) => connect(run, ed).catch(() => err(run, 'join failed')));
  const seats = eds.filter((e) => e.canEdit).length;
  print(`${SCRIPT}: ${label} joined (${seats} may edit), working for ${settings.stepSec} s`);
  const watch = watchProcesses();
  run.endAt = now() + (label === 'warmup' ? settings.warmupSec : settings.stepSec) * 1000;
  const workers = [
    ...eds.map((ed) => every(run, settings.presenceMs, () => sendPresence(run, ed, eds.filter((o) => o !== ed && o.cid).length), false)),
    ...eds.map((ed) => every(run, settings.saveMs, () => saveCut(run, ed))),
    every(run, settings.wordMs, () => fixWord(run, eds)),
    every(run, settings.reconnectMs, () => reconnect(run, eds)),
    // The API's own responsiveness beside the work: a slow probe means the process (or the machine) is starved.
    every(run, settings.probeMs, async () => { run.samples.push((await api.timed(`${run.label}:probe`, 'GET', '/health/live')).sample); }, false),
  ];
  await sleep(Math.max(0, run.endAt - now()));
  run.running = false;
  await Promise.all(workers);
  const use = watch.stop();
  const machineLoad = Math.round(os.loadavg()[0] * 10) / 10;
  await sleep(1500);
  for (const ed of eds) ed.socket?.disconnect();
  fanout(run, 'saved', run.savedAt, run.savedSeen);
  fanout(run, 'words', run.wordsAt, run.wordsSeen);
  const stored = await seed.storedDoc(run.editId);
  const check = stored ? checkCuts(stored.clips, run.cuts) : { lost: run.cuts, extra: NaN };
  return { label, editors: users.length, seats, run, use, check, machineLoad };
}

/** One row of the results table. @param {Awaited<ReturnType<typeof runStep>>} r */
function row(r) {
  const s = summarizeAll(r.run.samples, settings.stepSec);
  const get = (/** @type {string} */ k) => s.find((x) => x.label === `${r.label}:${k}`);
  const saves = get('save');
  const api = r.use.find((u) => u.name === 'api');
  return {
    editors: r.editors, seats: r.seats, saves: saves?.count ?? 0, savesPerSec: saves?.rps ?? 0, conflicts: r.run.count.conflicts, gaveUp: r.run.count.gaveUp,
    saveP50: saves?.p50 ?? null, saveP95: saves?.p95 ?? null, putP95: get('put')?.p95 ?? null,
    probeP95: get('probe')?.p95 ?? null,
    presenceP50: get('presence.fanout')?.p50 ?? null, presenceP95: get('presence.fanout')?.p95 ?? null,
    presenceDelivered: r.run.presenceWant ? Math.round((r.run.presenceGot / r.run.presenceWant) * 1000) / 10 : null,
    savedP95: get('saved.fanout')?.p95 ?? null, wordsP95: get('words.fanout')?.p95 ?? null, joinP95: get('join')?.p95 ?? null,
    cutsStored: r.run.cuts.length, cutsLost: r.check.lost.length, extraCutSec: r.check.extra, missedIncomplete: r.run.count.missedIncomplete,
    errors: Object.entries(r.run.count.errors).map(([k, v]) => `${k} x${v}`).join(', ') || 'none',
    machineLoad: r.machineLoad, apiCpuPct: api?.cpuPct ?? null, apiCpuSec: api?.cpuSec ?? null, apiRssMb: api?.rssMb ?? null,
    puts: get('put')?.count ?? 0, presenceSent: r.run.presenceSent.size, presenceGot: r.run.presenceGot,
    other: r.use.filter((u) => u.name !== 'api').map((u) => `${u.name} ${u.cpuPct}% ${u.rssMb} MB`).join(', '),
  };
}

/**
 * Signs everyone of a step in again: access tokens last minutes, and making
 * 50 accounts plus the earlier steps can take longer than that.
 * @param {Api} api
 * @param {LoadUser[]} users
 */
async function freshTokens(api, users) {
  await pool(users, 4, async (u) => {
    const r = await api.call('POST', '/api/auth/signin', { json: { email: u.email, password: u.password }, ip: u.ip });
    const token = str(field(r.body, 'data', 'accessToken'));
    if (token) u.token = token;
  });
}

async function main() {
  const api = new Api(target, { connections: 256, insecureTls: strEnv('LOAD_INSECURE_TLS') === '1' });
  const startedAt = new Date().toISOString();
  const t0 = now();
  /** @type {Sample[]} */
  const setup = [];
  /** @type {LoadUser[]} */
  let users = [];
  /** @type {import('./lib/coedit.mjs').Seeded | null} */
  let seed = null;
  try {
    const steps = settings.steps.split(',').map(Number).filter((n) => n > 0);
    const M = await loadMerge(outDir());
    users = await makeUsers(api, runId(), Math.max(...steps), setup);
    if (users.length < Math.max(...steps)) throw new Error(`Only ${users.length} accounts could sign in.`);
    seed = await seedTeam(users.map((u) => u.userId));
    /** @type {Sample[]} */
    const samples = [];
    /** @type {ReturnType<typeof row>[]} */
    const rows = [];
    // A short first round so lazily loaded code and new collections do not land on the first measured step.
    if (settings.warmupSec > 0) await runStep(api, seed, users.slice(0, Math.min(5, users.length)), M, 'warmup');
    for (const n of steps) {
      await freshTokens(api, users.slice(0, n));
      const r = await runStep(api, seed, users.slice(0, n), M);
      for (const x of r.run.samples) samples.push(x);
      rows.push(row(r));
      print(`${SCRIPT}: ${JSON.stringify(rows[rows.length - 1])}`);
      await sleep(2000);
    }
    const summaries = [...summarizeAll(setup, 0), ...summarizeAll(samples, settings.stepSec)];
    const targets = rows.flatMap((r) => [
      { label: `n${r.editors}:presence.fanout`, p95Ms: settings.lagMs, maxErrorRate: 0.01 },
      { label: `n${r.editors}:save`, maxErrorRate: 0 },
    ]);
    const verdicts = verdictsFor(summaries, targets);
    const intact = rows.every((r) => r.cutsLost === 0 && Math.abs(r.extraCutSec) < 0.05);
    const notes = [
      `Merge: ${rows.map((r) => `${r.editors} editors ${r.cutsStored} cuts stored, ${r.cutsLost} lost, ${r.extraCutSec} s extra cut`).join('; ')}.`,
      'presence.fanout / saved.fanout / words.fanout: from the send (or the saving PUT) to each other editor seeing it, one clock.',
    ];
    writeReport({ script: SCRIPT, target: target.href, startedAt, durationSec: Math.round((now() - t0) / 1000), settings, steps: summaries, targets, verdicts, notes, extra: { rows } }, outDir());
    process.exitCode = allPassed(verdicts) && intact ? 0 : 1;
  } catch (error) {
    printErr(`${SCRIPT}: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  } finally {
    await seed?.remove().catch(() => undefined);
    const cleanup = await deleteUsers(api, users);
    print(`${SCRIPT}: cleanup ${cleanup.deleted} accounts deleted, ${cleanup.failed} failed`);
    await api.close();
  }
}

await main();
