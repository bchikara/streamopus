#!/usr/bin/env node
// N studios x M people joining at once: LiveKit token, studio socket join,
// LiveKit signalling join, and how long a stage change takes to reach everyone.
//
//   TARGET=https://api.staging.example.net LOAD_VERIFY=outbox LOAD_OUTBOX_DIR=/mnt/outbox \
//   LOAD_ROOMS=50 LOAD_PEOPLE=4 LOAD_HOLD_SEC=60 node scripts/load/studio-join.mjs
//
// What this does NOT do: send real audio and video. livekit-client needs a
// browser WebRTC stack and no Node WebRTC package is installed, so each person
// opens LiveKit's signalling WebSocket (/rtc) and waits for the join answer,
// then holds it open without media. Media load per LiveKit node is measured
// with the LiveKit CLI (`lk load-test`, see docs/LOAD_AND_COST.md).
// One host account owns every room (sign-up allows 10 accounts an hour per
// address); the other people join by the guest link like real guests.
import { io } from 'socket.io-client';
import { Api, field, str, userIdOfToken } from './lib/http.mjs';
import { checkAddress } from './lib/guard.mjs';
import { allPassed, print, printErr, verdictsFor, writeReport } from './lib/report.mjs';
import { intEnv, now, outDir, pool, requireTarget, runId, sleep, strEnv, timed } from './lib/runner.mjs';
import { summarizeAll } from './lib/stats.mjs';
import { deleteUsers, makeSession, makeUsers } from './lib/users.mjs';

/** @typedef {import('./lib/stats.mjs').Sample} Sample */
/** @typedef {import('socket.io-client').Socket} Socket */
/** @typedef {{ name: string, token: string, userId: string, role: 'host' | 'guest', socket?: Socket, lk?: WebSocket }} Person */
/** @typedef {{ sessionId: string, people: Person[] }} Room */

const SCRIPT = 'studio-join';
const target = requireTarget(SCRIPT);
const settings = {
  rooms: intEnv('LOAD_ROOMS', 10, { min: 1, max: 500 }),
  people: intEnv('LOAD_PEOPLE', 4, { min: 1, max: 30 }),
  rampSec: intEnv('LOAD_RAMP_SEC', 20),
  holdSec: intEnv('LOAD_HOLD_SEC', 30),
  stageFlips: intEnv('LOAD_STAGE_FLIPS', 5),
  livekitSignal: strEnv('LOAD_LIVEKIT_SIGNAL', '1') === '1',
};
const TIMEOUT_MS = 15_000;

/** Starting assumptions: the whole join under 3 s at p95, a stage change reaches everyone within 500 ms. */
const TARGETS = [
  { label: 'join.total', p95Ms: 3000, maxErrorRate: 0.01 },
  { label: 'join.token', p95Ms: 300 },
  { label: 'join.socket', p95Ms: 1000 },
  { label: 'stage.fanout', p95Ms: 500, maxErrorRate: 0.01 },
];

/**
 * Resolves with the first `event` on the socket, or rejects after the timeout.
 * @param {Socket} socket
 * @param {string} event
 * @param {string} [failEvent]
 * @returns {Promise<unknown>}
 */
function once(socket, event, failEvent) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), TIMEOUT_MS);
    socket.once(event, (/** @type {unknown} */ data) => { clearTimeout(timer); resolve(data); });
    if (failEvent) socket.once(failEvent, () => { clearTimeout(timer); reject(new Error(failEvent)); });
  });
}

/**
 * Opens the studio socket and joins the room; resolves at the server's answer.
 * @param {Person} p
 * @param {string} sessionId
 */
async function socketJoin(p, sessionId) {
  const socket = io(target.origin, { auth: { token: p.token }, transports: ['websocket'], reconnection: false, timeout: TIMEOUT_MS, rejectUnauthorized: strEnv('LOAD_INSECURE_TLS') !== '1' });
  p.socket = socket;
  await once(socket, 'connect', 'connect_error');
  const answered = once(socket, 'existing-participants', 'join-error');
  socket.emit('join-studio', { studioId: sessionId, userName: p.name, isMicOn: false, isCameraOn: false });
  await answered;
  return { status: 'joined', ok: true, value: true };
}

/**
 * LiveKit signalling only: opens /rtc with the token and waits for the first answer (the join response).
 * @param {Person} p
 * @param {string} wsUrl
 */
async function livekitSignal(p, wsUrl) {
  const url = `${wsUrl.replace(/\/+$/, '')}/rtc?access_token=${encodeURIComponent(p.token)}&auto_subscribe=1&sdk=js&version=2.19.0&protocol=15&adaptive_stream=0`;
  const ws = new globalThis.WebSocket(url); // built into Node 22+
  ws.binaryType = 'arraybuffer';
  p.lk = ws;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout waiting for LiveKit join')), TIMEOUT_MS);
    ws.addEventListener('message', () => { clearTimeout(timer); resolve(true); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('livekit ws error')); }, { once: true });
  });
  return { status: 'joined', ok: true, value: true };
}

/**
 * One person's full join: token, socket, LiveKit signalling.
 * @param {Api} api
 * @param {Person} p
 * @param {string} sessionId
 * @returns {Promise<Sample[]>}
 */
async function joinOne(api, p, sessionId) {
  const t0 = now();
  /** @type {Sample[]} */
  const out = [];
  const tok = await api.timed('join.token', 'POST', '/api/livekit/token', { token: p.token, json: { roomName: sessionId, name: p.name } });
  out.push(tok.sample);
  const lkToken = str(field(tok.answer?.body, 'token'));
  const wsUrl = str(field(tok.answer?.body, 'wsUrl'));
  const sock = await timed('join.socket', () => socketJoin(p, sessionId));
  out.push(sock.sample);
  let ok = tok.sample.ok && sock.sample.ok;
  if (settings.livekitSignal && lkToken) {
    const guard = checkAddress(wsUrl, process.env, { name: 'LiveKit URL', protocols: ['ws:', 'wss:'] });
    if (!guard.ok) throw new Error(guard.reason);
    const sig = await timed('join.livekit-signal', () => livekitSignal({ ...p, token: lkToken }, wsUrl));
    out.push(sig.sample);
    ok = ok && sig.sample.ok;
  }
  out.push({ label: 'join.total', ok, status: ok ? 'joined' : 'failed', ms: now() - t0 });
  return out;
}

/**
 * The host puts the first guest on stage and off again; each flip is timed until every socket in the room saw it.
 * @param {Room} room
 * @returns {Promise<Sample[]>}
 */
async function stageFanout(room) {
  const host = room.people.find((p) => p.role === 'host');
  const guest = room.people.find((p) => p.role === 'guest');
  const sockets = room.people.map((p) => p.socket).filter((s) => s?.connected);
  if (!host?.socket || !guest || !sockets.length) return [];
  /** @type {Sample[]} */
  const out = [];
  for (let i = 0; i < settings.stageFlips; i++) {
    const all = sockets.map((s) => (s ? once(s, 'stage-state') : Promise.resolve(null)));
    const r = await timed('stage.fanout', async () => {
      host.socket?.emit('stage:set', { sessionId: room.sessionId, userId: guest.userId, on: i % 2 === 0 });
      await Promise.all(all);
      return { status: 'seen', ok: true, value: true };
    });
    out.push(r.sample);
    await sleep(250);
  }
  return out;
}

/**
 * Makes the rooms: one session each on the host account, plus its guest link.
 * @param {Api} api
 * @param {import('./lib/users.mjs').LoadUser} host
 * @param {string} run
 * @param {Sample[]} setup
 * @returns {Promise<Room[]>}
 */
async function makeRooms(api, host, run, setup) {
  const ids = await pool(Array.from({ length: settings.rooms }, (_, i) => i), 4, (i) => makeSession(api, host, `Load ${run} room ${i}`, setup));
  return pool(ids.filter(Boolean), 4, async (sessionId) => {
    const links = await api.timed('setup.invite-links', 'GET', `/api/sessions/${sessionId}/invite-links`, { token: host.token });
    setup.push(links.sample);
    const link = str(field(links.answer?.body, 'guest'));
    /** @type {Person[]} */
    const people = [{ name: 'Load host', token: host.token, userId: host.userId, role: 'host' }];
    for (let g = 1; g < settings.people && link; g++) {
      const enter = await api.timed('setup.guest-enter', 'POST', `/api/sessions/join/${encodeURIComponent(link)}/enter`, { json: { name: `Load guest ${g}` } });
      setup.push(enter.sample);
      const token = str(field(enter.answer?.body, 'accessToken'));
      if (token) people.push({ name: `Load guest ${g}`, token, userId: userIdOfToken(token), role: 'guest' });
    }
    return { sessionId, people };
  });
}

/** @param {Room[]} rooms */
function leaveAll(rooms) {
  for (const r of rooms) for (const p of r.people) { p.socket?.disconnect(); try { p.lk?.close(); } catch { /* already closed */ } }
}

/**
 * Joins every room (rooms spread over the ramp), then flips the stage.
 * @param {Api} api
 * @param {Room[]} rooms
 * @returns {Promise<Sample[]>}
 */
async function runJoins(api, rooms) {
  /** @type {Sample[]} */
  const samples = [];
  await Promise.all(rooms.map(async (room, i) => {
    await sleep(rooms.length > 1 ? (settings.rampSec * 1000 * i) / rooms.length : 0);
    const join = (/** @type {Person} */ p) => joinOne(api, p, room.sessionId)
      .catch((e) => [{ label: 'join.total', ok: false, status: String(e instanceof Error ? e.message : e).slice(0, 40), ms: 0 }]);
    // The host first, so guests find a running studio; then the guests all at once.
    const [host, ...guests] = room.people;
    samples.push(...(await join(host)));
    for (const list of await Promise.all(guests.map(join))) samples.push(...list);
  }));
  print(`${SCRIPT}: everyone joined, timing stage changes`);
  for (const list of await pool(rooms, 20, stageFanout)) samples.push(...list);
  return samples;
}

async function main() {
  const api = new Api(target, { connections: Math.min(512, settings.rooms * settings.people), insecureTls: strEnv('LOAD_INSECURE_TLS') === '1' });
  const run = runId();
  const startedAt = new Date().toISOString();
  /** @type {Sample[]} */
  const setup = [];
  /** @type {Array<{ token: string, mine: boolean }>} */
  let toDelete = [];
  /** @type {Room[]} */
  let rooms = [];
  const t0 = now();
  try {
    const [host] = await makeUsers(api, run, 1, setup);
    if (!host) throw new Error('The host account could not sign in; see setup steps.');
    toDelete.push(host);
    rooms = await makeRooms(api, host, run, setup);
    toDelete = [...toDelete, ...rooms.flatMap((r) => r.people.filter((p) => p.role === 'guest').map((p) => ({ token: p.token, mine: true })))];
    print(`${SCRIPT}: ${rooms.length} rooms, ${rooms.reduce((n, r) => n + r.people.length, 0)} people, joining over ${settings.rampSec} s`);
    const samples = await runJoins(api, rooms);
    print(`${SCRIPT}: holding ${settings.holdSec} s`);
    await sleep(settings.holdSec * 1000);
    leaveAll(rooms);
    const windowSec = Math.round((now() - t0) / 1000);
    const steps = [...summarizeAll(setup, 0), ...summarizeAll(samples, windowSec)];
    const verdicts = verdictsFor(steps, TARGETS);
    const cleanup = await deleteUsers(api, toDelete);
    const notes = [
      'No audio or video is sent: LiveKit is joined at the signalling level only (no WebRTC in Node). Use `lk load-test` for media load per node.',
      `Cleanup: ${cleanup.deleted} accounts deleted (host and guest identities), ${cleanup.failed} failed.`,
    ];
    writeReport({ script: SCRIPT, target: target.href, startedAt, durationSec: windowSec, settings, steps, targets: TARGETS, verdicts, notes }, outDir());
    process.exitCode = allPassed(verdicts) ? 0 : 1;
  } catch (error) {
    leaveAll(rooms);
    const cleanup = await deleteUsers(api, toDelete);
    printErr(`${SCRIPT}: ${error instanceof Error ? error.message : String(error)} (cleanup: ${cleanup.deleted} deleted, ${cleanup.failed} failed)`);
    process.exitCode = 1;
  } finally {
    await api.close();
  }
}

await main();
