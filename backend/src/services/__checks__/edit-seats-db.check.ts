/**
 * Co-editing seats (tracker collab-coedit-load-test; utils/editSeats.ts,
 * services/editSeats.ts, socket/handlers/editRoomHandlers.ts, the save in
 * controllers/editController.ts) against real sockets and a throwaway Mongo db:
 * - pure rules: holders per person, a second tab keeps its seat, the cap;
 * - a Creator edit (cap 3): three editors get seats, the fourth joins
 *   view-only with `full` and the line, and its save is refused 403
 *   `editors-full` while a seat holder's save is stored; a seat holder's
 *   second tab is not refused; a viewer never takes a seat or gets `full`;
 * - the plan is the edit's payer's (workspace owner), never the joiner's own;
 * - a seat holder leaving tells the room `edit:seat-free`; the waiting editor
 *   joins again, gets the seat and its save is stored;
 * - the owner moving to Pro (cap 10) lets the next editor in;
 * - USAGE_ENFORCE off: no cap at all;
 * - presence pacing (socket/handlers/editPresencePace.ts): small rooms at the
 *   editor's own pace, a big room's tab sends once now and then the latest
 *   position once its wait is over; a tab that left sends nothing more.
 *
 *   run (from backend/):  npx tsx src/services/__checks__/edit-seats-db.check.ts
 *   needs: CHECK_MONGO_URI (own mongod; its own database, dropped at the end).
 */
process.env.USAGE_ENFORCE = 'true';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';
import { saveAllowed, seatHolders, takesSeat } from '../../utils/editSeats';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean, detail?: unknown): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail).slice(0, 400)}`}\n`);
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const oid = () => new mongoose.Types.ObjectId();

interface Client { socket: ClientSocket; got: Array<{ event: string; data: unknown }> }
type Ack = { ok?: boolean; canEdit?: boolean; full?: { cap: number; line: string } };

function pure(): void {
  const h = seatHolders([{ userId: 'a', seat: true }, { userId: 'a', seat: true }, { userId: 'b', seat: true }, { userId: 'c', seat: false }, { seat: true }]);
  t('holders are people, not tabs', h.size === 2 && h.has('a') && h.has('b') && !h.has('c'));
  t('under the cap takes a seat', takesSeat(3, h, 'c'));
  t('at the cap is refused', !takesSeat(2, h, 'c'));
  t('a holder keeps their seat at the cap', takesSeat(2, h, 'a'));
  t('no cap: always', takesSeat(null, h, 'z') && saveAllowed(null, h, 'z'));
  t('save by a non-holder at the cap is refused', !saveAllowed(2, h, 'c') && saveAllowed(2, h, 'b'));
}

/** Presence pacing in a big room (socket/handlers/editPresencePace.ts): one send now, then the latest once the wait is over. */
async function pacing(): Promise<void> {
  const { presenceGapMs } = await import('../../utils/editPresence');
  const { pacePresence, forgetPace } = await import('../../socket/handlers/editPresencePace');
  t('small rooms are not slowed', presenceGapMs(10, 2400, 2000) < 250 && presenceGapMs(1, 2400, 2000) === 0);
  t('big rooms are, up to the most', presenceGapMs(50, 2400, 2000) === 1021 && presenceGapMs(200, 2400, 2000) === 2000);
  const io = { sockets: { adapter: { rooms: new Map([['r', { size: 60 }]]) } } } as never;
  const sent: number[] = [];
  const send = async (p: { at?: number }) => { sent.push(p.at ?? -1); };
  for (const at of [1, 2, 3]) await pacePresence(io, 's1', 'e1', 'r', { at }, send);
  t('the first goes out at once, the rest wait', JSON.stringify(sent) === '[1]', sent);
  await pause(1600);
  t('then the latest position goes out once', JSON.stringify(sent) === '[1,3]', sent);
  await pacePresence(io, 's2', 'e1', 'r', { at: 1 }, send);
  await pacePresence(io, 's2', 'e1', 'r', { at: 2 }, send);
  forgetPace('s2', 'e1');
  await pause(1600);
  t('a tab that left sends nothing more', JSON.stringify(sent) === '[1,3,1]', sent);
  forgetPace('s1', 'e1');
}

async function server(): Promise<{ port: number; close: () => void }> {
  const { registerEditRoomHandlers } = await import('../../socket/handlers/editRoomHandlers');
  const { setSocketRef } = await import('../socketRef');
  const httpServer = http.createServer();
  const io = new Server(httpServer);
  io.use((socket, next) => { socket.data.userId = (socket.handshake.auth as { userId?: string }).userId; next(); });
  io.on('connection', (socket) => { registerEditRoomHandlers(io, socket); });
  setSocketRef(io);
  return new Promise((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve({ port: (httpServer.address() as AddressInfo).port, close: () => { void io.close(); httpServer.close(); } }));
  });
}

function client(port: number, userId: string): Promise<Client> {
  const socket = connect(`http://127.0.0.1:${port}`, { auth: { userId }, transports: ['websocket'], forceNew: true });
  const c: Client = { socket, got: [] };
  socket.onAny((event: string, data: unknown) => { c.got.push({ event, data }); });
  return new Promise((resolve) => socket.on('connect', () => resolve(c)));
}
const join = (c: Client, editId: string): Promise<Ack> => new Promise((resolve) => c.socket.emit('edit:join', { editId }, (a: Ack) => resolve(a)));

interface Fixture { owner: string; editors: string[]; viewer: string; edit: string; doc: Record<string, unknown> }

async function seed(): Promise<Fixture> {
  const { Workspace } = await import('../../models/Workspace');
  const { Project, Edit, Recording } = await import('../../models/Project');
  const User = (await import('../../models/User')).default;
  const owner = oid(), viewer = oid();
  const editors = Array.from({ length: 6 }, () => oid());
  await User.collection.insertMany([
    { _id: owner, name: 'Olive Owner', email: 'o@example.test', plan: 'creator' },
    { _id: viewer, name: 'Vic Viewer', email: 'v@example.test', plan: 'creator' },
    // The joiners' own plans never matter: one of them is on Business.
    ...editors.map((_id, i) => ({ _id, name: `Ed ${i}`, email: `e${i}@example.test`, plan: i === 3 ? 'business' : 'creator' })),
  ]);
  const ws = oid(), project = oid(), recording = oid(), edit = oid();
  await Workspace.collection.insertOne({ _id: ws, name: 'Team', ownerId: owner, members: [{ userId: owner, role: 'owner' }, { userId: viewer, role: 'viewer' }, ...editors.map((userId) => ({ userId, role: 'editor' }))] });
  await Project.collection.insertOne({ _id: project, userId: owner, workspaceId: ws, name: 'Show' });
  await Recording.collection.insertOne({ _id: recording, projectId: project, userId: owner, name: 'Take', status: 'ready', duration: 20, audioOnly: true });
  const doc = { v: 1, format: 'landscape', clips: [{ id: 'k0', start: 0, end: 20 }], people: {}, layouts: [], overlays: [], sounds: [], captions: { on: true, style: 'clean' }, audio: { loudness: '-16' } };
  await Edit.collection.insertOne({ _id: edit, projectId: project, recordingId: recording, userId: owner, name: 'Cut', timeline: doc, rev: 1, duration: 20, updatedAt: new Date() });
  return { owner: String(owner), editors: editors.map(String), viewer: String(viewer), edit: String(edit), doc };
}

interface Res { statusCode: number; body: Record<string, unknown> }
async function put(userId: string, editId: string, body: Record<string, unknown>): Promise<Res> {
  const { saveEdit } = await import('../../controllers/editController');
  const res = { statusCode: 200, body: {} as Record<string, unknown>, status(n: number) { this.statusCode = n; return this; }, json(b: Record<string, unknown>) { this.body = b; return this; } };
  await saveEdit({ user: { userId }, params: { id: editId }, body, headers: {} } as never, res as never);
  return res;
}
const revOf = async (editId: string): Promise<number> => {
  const { Edit } = await import('../../models/Project');
  return ((await Edit.findById(editId).select('rev').lean<{ rev?: number }>())?.rev) ?? 1;
};
const cutAt = (doc: Record<string, unknown>, at: number) => ({ ...doc, clips: [{ id: 'k0', start: 0, end: at }, { id: `k${at}`, start: at + 1, end: 20 }] });

async function full(port: number, f: Fixture, c: Record<string, Client>): Promise<void> {
  const [e0, e1, e2, e3] = f.editors;
  c.a = await client(port, e0); c.b = await client(port, e1); c.c = await client(port, e2); c.d = await client(port, e3);
  const acks = [await join(c.a, f.edit), await join(c.b, f.edit), await join(c.c, f.edit)];
  t('three editors get seats on Creator', acks.every((a) => a.ok && a.canEdit && !a.full), acks);
  const d = await join(c.d, f.edit);
  t('the fourth joins view-only with the line (owner on Creator, own Business ignored)', d.ok === true && d.canEdit === false && d.full?.cap === 3 && /3 people are editing/.test(d.full?.line ?? ''), d);
  const refused = await put(e3, f.edit, { doc: cutAt(f.doc, 2), rev: await revOf(f.edit) });
  t('their save is refused 403 editors-full', refused.statusCode === 403 && refused.body.code === 'editors-full', refused);
  const stored = await put(e0, f.edit, { doc: cutAt(f.doc, 4), rev: await revOf(f.edit) });
  t('a seat holder saves', stored.statusCode === 200, stored.body);
  c.a2 = await client(port, e0);
  const tab = await join(c.a2, f.edit);
  t('a seat holder\'s second tab is not refused', tab.canEdit === true && !tab.full, tab);
  c.v = await client(port, f.viewer);
  const v = await join(c.v, f.edit);
  t('a viewer never takes a seat or hears "full"', v.ok === true && v.canEdit === false && !v.full, v);
}

async function freed(f: Fixture, c: Record<string, Client>): Promise<void> {
  const seen = c.d.got.length;
  c.b.socket.close();
  await pause(300);
  t('the room hears a seat is free', c.d.got.slice(seen).some((g) => g.event === 'edit:seat-free'));
  const again = await join(c.d, f.edit);
  t('the waiting editor joins again and gets the seat', again.canEdit === true && !again.full, again);
  const saved = await put(f.editors[3], f.edit, { doc: cutAt(f.doc, 6), rev: await revOf(f.edit) });
  t('and its save is stored', saved.statusCode === 200, saved.body);
}

async function upgrade(port: number, f: Fixture, c: Record<string, Client>): Promise<void> {
  c.e = await client(port, f.editors[4]);
  t('still full on Creator', (await join(c.e, f.edit)).full?.cap === 3);
  const User = (await import('../../models/User')).default;
  await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(f.owner) }, { $set: { plan: 'pro' } });
  const e = await join(c.e, f.edit);
  t('owner on Pro: the next editor gets a seat', e.canEdit === true && !e.full, e);
  const { env } = await import('../../config/env');
  await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(f.owner) }, { $set: { plan: 'creator' } });
  (env as { USAGE_ENFORCE: boolean }).USAGE_ENFORCE = false;
  c.f = await client(port, f.editors[5]);
  const off = await join(c.f, f.edit);
  t('USAGE_ENFORCE off: no cap', off.canEdit === true && !off.full, off);
  const saved = await put(f.editors[5], f.edit, { doc: cutAt(f.doc, 8), rev: await revOf(f.edit) });
  t('and saves go through', saved.statusCode === 200, saved.body);
  (env as { USAGE_ENFORCE: boolean }).USAGE_ENFORCE = true;
}

async function main(): Promise<void> {
  pure();
  await pacing();
  await openCheckDb('edit-seats');
  const f = await seed();
  const s = await server();
  const c: Record<string, Client> = {};
  try {
    await full(s.port, f, c);
    await freed(f, c);
    await upgrade(s.port, f, c);
  } finally {
    Object.values(c).forEach((x) => x.socket.close());
    s.close();
    await closeCheckDb();
  }
  process.stdout.write(`edit-seats-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main().catch((error: unknown) => { process.stdout.write(`edit-seats-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
