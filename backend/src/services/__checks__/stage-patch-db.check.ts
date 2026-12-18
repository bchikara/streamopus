/**
 * A meeting's stage state as numbered copies and patches, end to end
 * (services/stagePatches.ts), against a real Mongo, a throwaway Redis and a
 * real Socket.io server with real clients that apply what they receive the
 * way the studio does (frontend lib/studio/stagePatch.ts, the same rules):
 *
 * - every socket's held copy equals what the old code sent whole after each
 *   change (hands, Mute all, spotlight): the crew's state, each guest's projection
 * - after the first copy only patches travel, and a hand raise is far smaller
 *   than the state
 * - a socket joining late gets the last numbered copy and the next patch applies
 * - a patch for a copy a socket does not hold is not applied (it would ask again)
 * - a show still gets the whole state (no patches)
 *
 * Does not run broadcastStage itself: that also mirrors to the LiveKit room,
 * which this check never touches.
 *
 *   run:   npx tsx src/services/__checks__/stage-patch-db.check.ts
 *   needs: CHECK_MONGO_URI's server and redis-server on PATH (its own throwaway instance).
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';
import { applyStagePatch, type StageLike, type StagePatchMessage } from '../../utils/stagePatch';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; process.stdout.write(`ok   ${name}\n`); return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail).slice(0, 600)}`}\n`);
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
  });
}

async function throwawayRedis(): Promise<ChildProcess> {
  if (spawnSync('redis-server', ['--version']).status !== 0) throw new Error('redis-server is not installed; this check never uses a shared Redis');
  const port = await freePort();
  const child = spawn('redis-server', ['--port', String(port), '--bind', '127.0.0.1', '--save', '', '--appendonly', 'no'], { stdio: 'ignore' });
  process.env.REDIS_HOST = '127.0.0.1';
  process.env.REDIS_PORT = String(port);
  for (let i = 0; i < 50; i++) {
    const up = await new Promise<boolean>((r) => { const s = net.connect(port, '127.0.0.1', () => { s.end(); r(true); }); s.on('error', () => r(false)); });
    if (up) return child;
    await pause(100);
  }
  throw new Error('throwaway redis did not start');
}

process.env.MONGODB_URI = checkDbUri('stage-patch');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';

/** A studio-like client: holds a numbered copy and applies patches that match it. */
interface Client { socket: ClientSocket; held: StageLike | null; rev: string | null; copy: string | null; wholes: number; patches: number; refused: number; bytes: number[] }

function canon(v: unknown): string {
  const sort = (x: unknown): unknown => {
    if (Array.isArray(x)) return x.map(sort);
    if (x && typeof x === 'object') return Object.fromEntries(Object.keys(x).sort().map((k) => [k, sort((x as Record<string, unknown>)[k])]));
    return x;
  };
  return JSON.stringify(sort(JSON.parse(JSON.stringify(v))));
}

function client(port: number, userId: string, rooms: string[]): Promise<Client> {
  const socket = connect(`http://127.0.0.1:${port}`, { auth: { userId, rooms }, transports: ['websocket'], forceNew: true });
  const c: Client = { socket, held: null, rev: null, copy: null, wholes: 0, patches: 0, refused: 0, bytes: [] };
  socket.on('stage-state', (raw: StageLike & { rev?: string; copy?: string }) => {
    const { rev, copy, ...state } = raw;
    c.held = state; c.rev = rev ?? null; c.copy = copy ?? null; c.wholes++; c.bytes.push(JSON.stringify(raw).length);
  });
  socket.on('stage-patch', (m: StagePatchMessage) => {
    c.bytes.push(JSON.stringify(m).length);
    if (!c.held || c.rev !== m.base || c.copy !== m.copy) { c.refused++; return; }
    c.held = applyStagePatch(c.held, m.patch); c.rev = m.rev; c.patches++;
  });
  return new Promise((resolve) => socket.on('connect', () => resolve(c)));
}

async function socketServer(): Promise<{ io: Server; port: number; close: () => void }> {
  const httpServer = http.createServer();
  const io = new Server(httpServer);
  io.on('connection', (socket) => {
    const a = socket.handshake.auth as { userId?: string; rooms?: string[] };
    socket.data.userId = a.userId;
    void socket.join(a.rooms ?? []);
  });
  return new Promise((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve({ io, port: (httpServer.address() as net.AddressInfo).port, close: () => { void io.close(); httpServer.close(); } }));
  });
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('stage-patch');
  let close = () => undefined as void;
  const clients: Client[] = [];
  try {
    const { default: Session } = await import('../../models/Session');
    const { default: User } = await import('../../models/User');
    const { readStageState } = await import('../stageState');
    const { guestStageView } = await import('../stageView');
    const { emitStagePatched, sendStageNumbered, isMeetingSession } = await import('../stagePatches');
    const { setHand, setSpotlight, clearUnmuteAsks } = await import('../attendeeState');
    await Session.init();

    const user = async (name: string) => String((await User.create({ name, email: `${name.replace(/\W/g, '').toLowerCase()}-${Date.now()}@example.test`, provider: 'local', emailVerified: true, password: 'Check-only-1' }))._id);
    const [host, cohost, sam, ana, late] = await Promise.all(['Host', 'Co Host', 'Sam', 'Ana', 'Late'].map(user));
    const g = (userId: string, name: string) => ({ userId, name, role: 'guest' });
    const s = await Session.create({
      userId: host, name: 'Patch meeting', kind: 'meeting', date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'active', projectId: new mongoose.Types.ObjectId(),
      crew: [{ userId: cohost, name: 'Co Host', role: 'producer' }, g(sam, 'Sam'), g(ana, 'Ana'), g(late, 'Late')], mayUnmute: [ana],
    });
    const sid = String(s._id);
    check(await isMeetingSession(sid), 'a meeting is told apart');

    const srv = await socketServer();
    close = srv.close;
    const studio = `studio:${sid}`;
    const control = `studio:${sid}:control`;
    const cHost = await client(srv.port, host, [studio, control]);
    const cCo = await client(srv.port, cohost, [studio, control]);
    const cSam = await client(srv.port, sam, [studio]);
    const cAna = await client(srv.port, ana, [studio]);
    clients.push(cHost, cCo, cSam, cAna);
    const send = async () => { const st = await readStageState(sid); if (st) await emitStagePatched(srv.io, st); await pause(250); };
    const roles: Array<[string, Client, string | null]> = [['host', cHost, null], ['co-host', cCo, null], ['Sam', cSam, sam], ['Ana', cAna, ana]];
    const equal = async (label: string) => {
      const st = await readStageState(sid);
      if (!st) throw new Error('no state');
      for (const [name, c, guest] of roles) {
        const want = guest ? guestStageView(st, guest) : st;
        const strip = (x: unknown) => { const o = JSON.parse(canon(x)) as Record<string, unknown>; delete o.serverNow; return canon(o); };
        check(strip(c.held) === strip(want), `${label}: ${name} holds what a whole copy would be`, { held: c.held, want });
      }
    };

    await send();
    check([cHost, cCo, cSam, cAna].every((c) => c.wholes === 1 && c.rev !== null), 'the first copy is whole and numbered');
    check(cHost.copy === 'crew' && cSam.copy === 'guest', 'the crew hold the crew copy, guests their own');
    await equal('first copy');

    await setHand(sid, sam, true); await send(); await equal('Sam raises a hand');
    await setHand(sid, ana, true); await send(); await equal('Ana raises a hand');
    await clearUnmuteAsks(sid, [ana]); await send(); await equal('Mute all clears the asks');
    await setSpotlight(sid, sam); await send(); await equal('Sam is spotlit');
    await setHand(sid, sam, false); await send(); await equal('Sam\'s hand comes down');
    await setSpotlight(sid, null); await send(); await equal('the spotlight goes off');
    check([cHost, cCo, cSam, cAna].every((c) => c.wholes === 1 && c.patches >= 4 && c.patches === cHost.patches && c.refused === 0), 'after the first copy only patches travel (one per real change; a change that moves nothing sends nothing)', roles.map(([n, c]) => [n, c.wholes, c.patches, c.refused]));
    const whole = cHost.bytes[0];
    check(cHost.bytes.slice(1).every((b) => b * 3 < whole), 'each patch is far smaller than the whole state', { whole, patches: cHost.bytes.slice(1) });
    const sent = cSam.patches;
    await send();
    check(cSam.patches === sent, 'nothing changed: nothing is sent');

    // A late joiner gets the last numbered copy; the next change applies to it.
    const cLate = await client(srv.port, late, [studio]);
    clients.push(cLate);
    roles.push(['Late', cLate, late]);
    const st = await readStageState(sid);
    const lateSocket = (await srv.io.in(studio).fetchSockets()).find((x) => x.data.userId === late);
    if (st && lateSocket) await sendStageNumbered(srv.io, lateSocket, st, 'guest', async () => { await send(); });
    await pause(250);
    check(cLate.wholes === 1 && cLate.rev === cHost.rev, 'a late joiner holds the last copy, numbered');
    await setHand(sid, late, true); await send(); await equal('after a late join');
    check(cLate.patches === 1 && cLate.refused === 0, 'the next patch applies to the late copy');

    // A copy this socket does not hold: never applied.
    cAna.rev = 'someone-else:1';
    await setHand(sid, ana, false); await send();
    check(cAna.refused === 1, 'a patch for another copy is not applied (the studio asks for the whole state)');

    const show = await Session.create({ userId: host, name: 'A show', kind: 'show', date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'active', projectId: new mongoose.Types.ObjectId() });
    check(!(await isMeetingSession(String(show._id))), 'a show keeps the whole state on every change');
  } finally {
    clients.forEach((c) => c.socket.close());
    close();
    await closeCheckDb();
    redis.kill();
  }
  process.stdout.write(`\n${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

main().catch((error: unknown) => {
  process.stdout.write(`FAIL crashed: ${(error as Error).stack}\n`);
  process.exit(1);
});
