#!/usr/bin/env node
// Busy studios: rooms of four (host, producer, two guests) join, then the host
// switches scenes and the producer puts a poll graphic on and off air, in every
// room at once. Rooms are added in steps (LOAD_ROOM_STEPS) to find where the
// signalling lag (action sent -> all four sockets saw it) passes 250 ms at p95.
//
//   TARGET=http://127.0.0.1:18571 LOAD_ALLOW_LOCAL=1 LOAD_SPOOF_IPS=1 LOAD_VERIFY=mongo \
//   LOAD_MONGO_URI=mongodb://127.0.0.1:27017/cue-load LOAD_ROOM_STEPS=10,25,50,100 \
//   LOAD_STEP_SEC=30 node scripts/load/studio-room.mjs
//
// The poll graphic's own path is debounced by design (interact-state 150 ms,
// the stage copy 1 s, socket/handlers/interactHandlers.ts), so graphic.fanout
// includes those 150 ms. No audio or video is sent (see studio-join.mjs).
import { Api, field, ipFor, str, userIdOfToken } from './lib/http.mjs';
import { checkAddress } from './lib/guard.mjs';
import { allPassed, print, printErr, verdictsFor, writeReport } from './lib/report.mjs';
import { intEnv, now, outDir, pool, requireTarget, runId, sleep, strEnv, timed } from './lib/runner.mjs';
import { summarizeAll } from './lib/stats.mjs';
import { livekitSignal, onceWhere, socketJoin } from './lib/studio.mjs';
import { deleteUsers, makeSession, makeUsers } from './lib/users.mjs';

/** @typedef {import('./lib/stats.mjs').Sample} Sample */
/** @typedef {import('socket.io-client').Socket} Socket */
/** @typedef {{ name: string, token: string, userId: string, role: 'host' | 'producer' | 'guest', ip: string, socket?: Socket, lk?: WebSocket }} Person */
/** @typedef {{ sessionId: string, people: Person[], pollId: string, scene: number, air: boolean }} Room */

const SCRIPT = 'studio-room';
const target = requireTarget(SCRIPT);
const settings = {
  steps: strEnv('LOAD_ROOM_STEPS', '10,25,50'),
  stepSec: intEnv('LOAD_STEP_SEC', 30, { min: 5 }),
  actionMs: intEnv('LOAD_ACTION_MS', 2000, { min: 200 }),
  livekitSignal: strEnv('LOAD_LIVEKIT_SIGNAL', '1') === '1',
  lagMs: intEnv('LOAD_LAG_MS', 250),
};
const SCENES = ['a', 'b', 'c'];
const ROLES = /** @type {const} */ (['producer', 'guest', 'guest']);

/**
 * The host's setup with three scenes every room switches between.
 * @param {Api} api
 * @param {import('./lib/users.mjs').LoadUser} host
 */
async function makeSetup(api, host) {
  const scenes = SCENES.map((id) => ({ id, name: `Scene ${id}`, layers: [] }));
  const r = await api.call('POST', '/api/setups', { token: host.token, ip: host.ip, json: { name: 'Load setup', scenes } });
  const setup = field(r.body, 'setup');
  const id = str(field(setup, 'id')) || str(field(setup, '_id'));
  if (!id) throw new Error(`Could not make the setup (${r.status})`);
  return id;
}

/**
 * One room: a session, a producer (an account: the producer link needs one) by the producer link, and two guests by the guest link.
 * @param {Api} api
 * @param {import('./lib/users.mjs').LoadUser} host
 * @param {import('./lib/users.mjs').LoadUser} producer
 * @param {number} i
 * @param {Sample[]} setup
 * @returns {Promise<Room | null>}
 */
async function makeRoom(api, host, producer, i, setup) {
  const sessionId = await makeSession(api, host, `Load room ${i}`, setup);
  if (!sessionId) return null;
  const links = await api.timed('setup.invite-links', 'GET', `/api/sessions/${sessionId}/invite-links`, { token: host.token, ip: host.ip });
  setup.push(links.sample);
  /** @type {Person[]} */
  const people = [{ name: 'Load host', token: host.token, userId: host.userId, role: 'host', ip: host.ip }];
  for (const [k, role] of ROLES.entries()) {
    const link = str(field(links.answer?.body, role === 'producer' ? 'producer' : 'guest'));
    const ip = role === 'producer' ? producer.ip : ipFor(10_000 + i * 4 + k);
    const signedIn = role === 'producer' ? producer.token : undefined;
    const enter = await api.timed('setup.enter', 'POST', `/api/sessions/join/${encodeURIComponent(link)}/enter`, { json: { name: `Load ${role} ${k}` }, ip, token: signedIn });
    setup.push(enter.sample);
    const token = signedIn && enter.sample.ok ? signedIn : str(field(enter.answer?.body, 'accessToken'));
    if (token) people.push({ name: `Load ${role} ${k}`, token, userId: userIdOfToken(token), role, ip });
  }
  return { sessionId, people, pollId: '', scene: 0, air: false };
}

/**
 * Token, socket join and LiveKit signalling for one person.
 * @param {Api} api
 * @param {Person} p
 * @param {string} sessionId
 * @returns {Promise<Sample[]>}
 */
async function joinOne(api, p, sessionId) {
  const t0 = now();
  const tok = await api.timed('join.token', 'POST', '/api/livekit/token', { token: p.token, ip: p.ip, json: { roomName: sessionId, name: p.name } });
  const sock = await timed('join.socket', () => socketJoin(target, p, sessionId));
  /** @type {Sample[]} */
  const out = [tok.sample, sock.sample];
  const lkToken = str(field(tok.answer?.body, 'token'));
  if (settings.livekitSignal && lkToken) {
    const wsUrl = str(field(tok.answer?.body, 'wsUrl'));
    const guard = checkAddress(wsUrl, process.env, { name: 'LiveKit URL', protocols: ['ws:', 'wss:'] });
    if (!guard.ok) throw new Error(guard.reason);
    out.push((await timed('join.livekit-signal', () => livekitSignal(p, lkToken, wsUrl))).sample);
  }
  const ok = out.every((s) => s.ok);
  out.push({ label: 'join.total', ok, status: ok ? 'joined' : 'failed', ms: now() - t0 });
  return out;
}

/**
 * Producer makes and opens the poll used as the graphic; host puts the setup on.
 * @param {Room} room
 * @param {string} setupId
 */
async function primeRoom(room, setupId) {
  const host = room.people[0].socket;
  const producer = room.people.find((p) => p.role === 'producer')?.socket;
  if (!host || !producer) return;
  host.emit('scene:set', { sessionId: room.sessionId, setupId, sceneId: SCENES[0] });
  const made = onceWhere(producer, 'interact-state', (d) => Array.isArray(field(d, 'polls')) && /** @type {unknown[]} */ (field(d, 'polls')).length > 0);
  producer.emit('interact:act', { sessionId: room.sessionId, clientId: 'mk', action: { type: 'poll:create', draft: { kind: 'single', question: 'Which scene?', options: ['A', 'B'] } } });
  const polls = /** @type {unknown[]} */ (field(await made, 'polls'));
  room.pollId = str(field(polls[0], 'id'));
  producer.emit('interact:act', { sessionId: room.sessionId, clientId: 'go', action: { type: 'poll:launch', id: room.pollId } });
  await sleep(300);
}

/**
 * One action in a room, alternating: the host switches to the next scene, or the producer toggles the graphic.
 * Timed until every socket in the room saw the change.
 * @param {Room} room
 * @param {string} setupId
 * @param {string} level
 * @param {number} i
 * @returns {Promise<Sample>}
 */
async function act(room, setupId, level, i) {
  const sockets = room.people.map((p) => p.socket).filter((s) => s?.connected);
  if (i % 2 === 0) {
    room.scene = (room.scene + 1) % SCENES.length;
    const sceneId = SCENES[room.scene];
    const seen = sockets.map((s) => onceWhere(/** @type {Socket} */ (s), 'stage-state', (d) => str(field(d, 'scene', 'sceneId')) === sceneId));
    const r = await timed(`${level}:scene.fanout`, async () => {
      room.people[0].socket?.emit('scene:set', { sessionId: room.sessionId, setupId, sceneId });
      await Promise.all(seen);
      return { status: 'seen', ok: true, value: true };
    });
    return r.sample;
  }
  room.air = !room.air;
  const want = room.air;
  const seen = sockets.map((s) => onceWhere(/** @type {Socket} */ (s), 'interact-state', (d) => Boolean(field(d, 'air')) === want));
  const producer = room.people.find((p) => p.role === 'producer')?.socket;
  const r = await timed(`${level}:graphic.fanout`, async () => {
    producer?.emit('interact:act', { sessionId: room.sessionId, clientId: `air${i}`, action: { type: 'air', target: want ? { kind: 'poll', id: room.pollId } : null } });
    await Promise.all(seen);
    return { status: 'seen', ok: true, value: true };
  });
  return r.sample;
}

/**
 * Every room acts every actionMs (rooms spread over the interval) for stepSec.
 * @param {Room[]} rooms
 * @param {string} setupId
 * @param {string} level
 */
async function actAll(rooms, setupId, level) {
  /** @type {Sample[]} */
  const out = [];
  const end = now() + settings.stepSec * 1000;
  await Promise.all(rooms.map(async (room, k) => {
    await sleep((settings.actionMs * k) / rooms.length);
    for (let i = 0; now() < end; i++) {
      const t0 = now();
      out.push(await act(room, setupId, level, i).catch(() => ({ label: `${level}:error`, ok: false, status: 'error', ms: 0 })));
      await sleep(Math.max(0, settings.actionMs - (now() - t0)));
    }
  }));
  return out;
}

/** @param {Room[]} rooms */
function leaveAll(rooms) {
  for (const r of rooms) for (const p of r.people) { p.socket?.disconnect(); try { p.lk?.close(); } catch { /* already closed */ } }
}

/**
 * Adds rooms up to each step, then acts in all of them. Stops after the first step over the lag.
 * @param {Api} api
 * @param {import('./lib/users.mjs').LoadUser} host
 * @param {import('./lib/users.mjs').LoadUser} producer
 * @param {string} setupId
 * @param {Room[]} rooms
 * @param {Sample[]} setup
 */
async function runSteps(api, host, producer, setupId, rooms, setup) {
  /** @type {Sample[]} */
  const samples = [];
  const steps = settings.steps.split(',').map(Number).filter((n) => n > 0);
  /** @type {Array<{ rooms: number, sceneP95: number | null }>} */
  const curve = [];
  for (const want of steps) {
    const fresh = (await pool(Array.from({ length: want - rooms.length }, (_, k) => rooms.length + k), 4, (i) => makeRoom(api, host, producer, i, setup))).filter((r) => r !== null);
    await pool(fresh, 10, async (room) => {
      const [first, ...rest] = room.people;
      samples.push(...(await joinOne(api, first, room.sessionId).catch(() => [])));
      for (const list of await Promise.all(rest.map((p) => joinOne(api, p, room.sessionId).catch(() => [])))) samples.push(...list);
      await primeRoom(room, setupId).catch(() => undefined);
    });
    rooms.push(...fresh);
    print(`${SCRIPT}: ${rooms.length} rooms joined, acting for ${settings.stepSec} s`);
    const acted = await actAll(rooms, setupId, `r${rooms.length}`);
    samples.push(...acted);
    const scene = summarizeAll(acted.filter((s) => s.label.endsWith('scene.fanout')), settings.stepSec)[0];
    curve.push({ rooms: rooms.length, sceneP95: scene?.p95 ?? null });
    if (scene?.p95 && scene.p95 > settings.lagMs) { print(`${SCRIPT}: scene lag p95 ${scene.p95} ms > ${settings.lagMs} ms at ${rooms.length} rooms; stopping`); break; }
  }
  return { samples, curve };
}

async function main() {
  const api = new Api(target, { connections: 256, insecureTls: strEnv('LOAD_INSECURE_TLS') === '1' });
  const run = runId();
  const startedAt = new Date().toISOString();
  const t0 = now();
  /** @type {Sample[]} */
  const setup = [];
  /** @type {Room[]} */
  const rooms = [];
  /** @type {Array<{ token: string, mine: boolean, ip?: string, password?: string }>} */
  let toDelete = [];
  try {
    const [host, producer] = await makeUsers(api, run, 2, setup);
    if (!host || !producer) throw new Error('The host and producer accounts could not sign in; see setup steps.');
    toDelete.push(host, producer);
    const setupId = await makeSetup(api, host);
    const { samples, curve } = await runSteps(api, host, producer, setupId, rooms, setup);
    leaveAll(rooms);
    toDelete = [...toDelete, ...rooms.flatMap((r) => r.people.filter((p) => p.role === 'guest').map((p) => ({ token: p.token, mine: true, ip: p.ip })))];
    const windowSec = Math.round((now() - t0) / 1000);
    const steps = [...summarizeAll(setup, 0), ...summarizeAll(samples, settings.stepSec)];
    const targets = [{ label: 'join.total', p95Ms: 3000, maxErrorRate: 0.01 }, ...curve.map((c) => ({ label: `r${c.rooms}:scene.fanout`, p95Ms: settings.lagMs, maxErrorRate: 0.01 }))];
    const verdicts = verdictsFor(steps, targets);
    const cleanup = await deleteUsers(api, toDelete);
    const notes = [
      `Lag curve (scene change reaching all four, p95): ${curve.map((c) => `${c.rooms} rooms ${c.sceneP95 ?? '-'} ms`).join('; ')}.`,
      'graphic.fanout includes the 150 ms trailing send of interact-state (by design).',
      `Cleanup: ${cleanup.deleted} accounts deleted (host and guest identities), ${cleanup.failed} failed.`,
    ];
    writeReport({ script: SCRIPT, target: target.href, startedAt, durationSec: windowSec, settings, steps, targets, verdicts, notes, extra: { curve } }, outDir());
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
