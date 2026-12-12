/**
 * bug-demoted-producer-socket-room: a producer demoted to guest, or removed,
 * stops getting crew-only events at once (services/crewRoom.ts,
 * services/roleChange.ts moveSockets, socket/handlers/moderationHandlers.ts).
 *
 * A real Socket.IO server and real clients (in-memory adapter; the same
 * fetchSockets/leave calls the Redis adapter carries to other instances):
 * - demote, then a crew event (stream-health to the control room) is not
 *   received by any of their tabs, a tab outside the studio room included;
 *   the host still gets it
 * - a socket still in the control room is sent the guest's stage copy
 *   (emitStage re-checks the producers list)
 * - removal leaves the crew and presenter rooms at once, before the grace
 * - every local socket of that person forgets its cached role
 *
 *   run (from backend/):  npx tsx src/services/__checks__/crew-room.check.ts
 *   needs: nothing running.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { memoryStore, setStudioStoreForChecks } from '../studioStore';
import { moveSockets } from '../roleChange';
import { crewRoomOf, dropFromCrew, listenForCrewChanges } from '../crewRoom';
import { emitStage } from '../stageView';
import type { StageState } from '../stageState';
import { DEFAULT_SHOW } from '../../utils/showState';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean, detail?: unknown): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const SID = '0123456789abcdef01234567';
const PRODUCER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const HOST = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const CONTROL = crewRoomOf(SID);

interface Client { socket: ClientSocket; got: Array<{ event: string; data: unknown }> }

function server(): Promise<{ io: Server; port: number; close: () => void }> {
  const httpServer = http.createServer();
  const io = new Server(httpServer);
  io.use((socket, next) => {
    const auth = socket.handshake.auth as { userId?: string; rooms?: string[] };
    socket.data.userId = auth.userId;
    socket.data.roles = new Map([[SID, { role: 'producer', at: Date.now() }]]);
    for (const r of auth.rooms ?? []) void socket.join(r);
    next();
  });
  listenForCrewChanges(io);
  return new Promise((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve({ io, port: (httpServer.address() as AddressInfo).port, close: () => { void io.close(); httpServer.close(); } }));
  });
}

function client(port: number, userId: string, rooms: string[]): Promise<Client> {
  const socket = connect(`http://127.0.0.1:${port}`, { auth: { userId, rooms }, transports: ['websocket'], forceNew: true });
  const c: Client = { socket, got: [] };
  socket.onAny((event: string, data: unknown) => { c.got.push({ event, data }); });
  return new Promise((resolve) => socket.on('connect', () => resolve(c)));
}

const crewEvent = (c: Client) => c.got.filter((g) => g.event === 'stream-health').length;

const state = (producers: string[]): StageState => ({
  sessionId: SID, hostId: HOST, stage: [HOST], order: [HOST], looks: {}, producers, talks: [], talkback: [],
  scene: null, guestCan: { screen: true, chat: true, unmute: true }, mayUnmute: [], show: DEFAULT_SHOW, serverNow: 1,
  next: { sceneId: 'secret-next' }, needConsent: [], presenters: [],
} as unknown as StageState);

async function demote(io: Server, port: number): Promise<void> {
  const tab = await client(port, PRODUCER, [`studio:${SID}`, CONTROL]);
  // A second tab in the control room only (never joined the studio room or its personal room).
  const stray = await client(port, PRODUCER, [CONTROL]);
  const host = await client(port, HOST, [`studio:${SID}`, CONTROL]);
  io.to(CONTROL).emit('stream-health', { n: 1 });
  await pause(150);
  t('before: the producer gets crew events', crewEvent(tab) === 1 && crewEvent(stray) === 1);

  const n = await moveSockets(io, SID, PRODUCER, 'guest');
  t('demote finds both tabs', n === 2, n);
  const local = [...io.of('/').sockets.values()].filter((s) => s.data.userId === PRODUCER);
  t('demote: every tab forgets its cached role', local.every((s) => !(s.data.roles as Map<string, unknown>).has(SID)));
  io.to(CONTROL).emit('stream-health', { n: 2 });
  await pause(150);
  t('demote, then a crew event is not received', crewEvent(tab) === 1 && crewEvent(stray) === 1, { tab: crewEvent(tab), stray: crewEvent(stray) });
  t('the host still gets it', crewEvent(host) === 2, crewEvent(host));

  // A socket that is somehow still in the control room gets the guest's stage copy, not the crew's.
  for (const s of local) void s.join(CONTROL);
  await emitStage(io, state([]));
  await pause(150);
  const stages = tab.got.filter((g) => g.event === 'stage-state').map((g) => g.data as { next?: unknown });
  const hostStage = host.got.filter((g) => g.event === 'stage-state').map((g) => g.data as { next?: unknown });
  t('a stale control socket gets the guest stage view', stages.length === 1 && !stages[0].next, stages);
  t('the host gets the full stage view', hostStage.length === 1 && Boolean(hostStage[0].next));
  for (const c of [tab, stray, host]) c.socket.close();
}

async function removal(io: Server, port: number): Promise<void> {
  const tab = await client(port, PRODUCER, [`studio:${SID}`, CONTROL, `studio:${SID}:presenter`]);
  const n = await dropFromCrew(io, SID, PRODUCER, [`studio:${SID}:presenter`]);
  io.to(CONTROL).emit('stream-health', { n: 3 });
  io.to(`studio:${SID}:presenter`).emit('stream-health', { n: 4 });
  await pause(150);
  t('removal: out of the crew and presenter rooms at once', n === 1 && crewEvent(tab) === 0, crewEvent(tab));
  io.to(`studio:${SID}`).emit('participant-left', {});
  await pause(150);
  t('removal: still in the studio room for its own leave', tab.got.some((g) => g.event === 'participant-left'));
  tab.socket.close();
}

function wiring(): void {
  const src = (rel: string) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');
  const mod = src('socket/handlers/moderationHandlers.ts');
  t('participant:remove drops the crew room before the 15 s grace', mod.indexOf('dropFromCrew(io, sessionId, userId') > 0 && mod.indexOf('dropFromCrew(io, sessionId, userId') < mod.indexOf('setTimeout('));
  t('every studio instance listens for role forgets', /listenForCrewChanges\(io\)/.test(src('socket/studioSignaling.ts')));
}

async function main(): Promise<void> {
  setStudioStoreForChecks(memoryStore());
  const { io, port, close } = await server();
  try {
    await demote(io, port);
    await removal(io, port);
    wiring();
  } finally {
    close();
  }
  process.stdout.write(`crew-room: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main().catch((error: unknown) => { process.stdout.write(`crew-room crashed: ${(error as Error).stack}\n`); process.exit(1); });
