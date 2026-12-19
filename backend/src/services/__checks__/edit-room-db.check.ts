/**
 * collab-coediting phase 1: presence rooms in the editor and safe concurrent
 * saves (services/editRoom.ts, socket/handlers/editRoomHandlers.ts,
 * controllers/editController.ts saveEdit).
 *
 * A real Socket.IO server and clients (in-memory adapter; the same
 * fetchSockets/leave calls the Redis adapter carries) on a throwaway Mongo db:
 * - an editor joins with canEdit, a viewer joins read only, an outsider and a
 *   trashed edit are refused; the room name carries the workspace
 * - presence reaches the others, cleaned (unknown words and junk dropped),
 *   never the outsider; a burst is rate limited
 * - a save announces `edit:saved` with parts and the saver's name
 * - removing a member takes them out of the room at once (`edit:gone`),
 *   a role change says `edit:access`; access is re-checked on a presence
 *   message even without that push
 * - two saves on the same rev: the second gets 409 with the stored edit, a
 *   `force` flag no longer overwrites, a viewer cannot save
 *
 *   run (from backend/):  npx tsx src/services/__checks__/edit-room-db.check.ts
 *   needs: Mongo (CHECK_MONGO_URI or localhost:27017).
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import mongoose from 'mongoose';
import { Server } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
const t = (name: string, ok: boolean, detail?: unknown): void => {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
const oid = () => new mongoose.Types.ObjectId();

interface Client { socket: ClientSocket; got: Array<{ event: string; data: unknown }> }
const count = (c: Client, event: string) => c.got.filter((g) => g.event === event).length;
const last = (c: Client, event: string) => [...c.got].reverse().find((g) => g.event === event)?.data as Record<string, unknown> | undefined;

async function server(): Promise<{ io: Server; port: number; close: () => void }> {
  const { registerEditRoomHandlers } = await import('../../socket/handlers/editRoomHandlers');
  const { guardPayloads } = await import('../../socket/payloadGuard');
  const { setSocketRef } = await import('../socketRef');
  const httpServer = http.createServer();
  const io = new Server(httpServer);
  io.use((socket, next) => { socket.data.userId = (socket.handshake.auth as { userId?: string }).userId; next(); });
  io.on('connection', (socket) => { guardPayloads(socket); registerEditRoomHandlers(io, socket); });
  setSocketRef(io);
  return new Promise((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve({ io, port: (httpServer.address() as AddressInfo).port, close: () => { void io.close(); httpServer.close(); } }));
  });
}

function client(port: number, userId: string): Promise<Client> {
  const socket = connect(`http://127.0.0.1:${port}`, { auth: { userId }, transports: ['websocket'], forceNew: true });
  const c: Client = { socket, got: [] };
  socket.onAny((event: string, data: unknown) => { c.got.push({ event, data }); });
  return new Promise((resolve) => socket.on('connect', () => resolve(c)));
}

const join = (c: Client, editId: string): Promise<Record<string, unknown>> => new Promise((resolve) => c.socket.emit('edit:join', { editId }, (a: Record<string, unknown>) => resolve(a)));

interface Fixture { owner: string; editor: string; viewer: string; outsider: string; ws: mongoose.Types.ObjectId; edit: string; trashed: string }

async function seed(): Promise<Fixture> {
  const { Workspace } = await import('../../models/Workspace');
  const { Project, Edit } = await import('../../models/Project');
  const User = (await import('../../models/User')).default;
  const [owner, editor, viewer, outsider] = [oid(), oid(), oid(), oid()];
  await User.collection.insertMany([owner, editor, viewer, outsider].map((_id, i) => ({ _id, name: ['Olive Owner', 'Maya Editor', 'Vic Viewer', 'Otto Outside'][i], email: `u${i}@example.test` })));
  const ws = oid();
  await Workspace.collection.insertOne({ _id: ws, name: 'Team', ownerId: owner, members: [{ userId: owner, role: 'owner' }, { userId: editor, role: 'editor' }, { userId: viewer, role: 'viewer' }] });
  await Workspace.collection.insertOne({ _id: oid(), name: 'Other', ownerId: outsider, members: [{ userId: outsider, role: 'owner' }] });
  const project = oid();
  await Project.collection.insertOne({ _id: project, userId: owner, workspaceId: ws, name: 'Show' });
  const doc = { v: 1, format: 'landscape', clips: [{ id: 'k0', start: 0, end: 10 }], people: {}, layouts: [], overlays: [], sounds: [], captions: { on: true, style: 'clean' }, audio: { loudness: '-16' } };
  const edit = oid(), trashed = oid();
  await Edit.collection.insertMany([
    { _id: edit, projectId: project, recordingId: oid(), userId: owner, name: 'Cut', timeline: doc, rev: 1, updatedAt: new Date() },
    { _id: trashed, projectId: project, recordingId: oid(), userId: owner, name: 'Gone', timeline: doc, rev: 1, deletedAt: new Date(), updatedAt: new Date() },
  ]);
  return { owner: String(owner), editor: String(editor), viewer: String(viewer), outsider: String(outsider), ws, edit: String(edit), trashed: String(trashed) };
}

async function joins(port: number, f: Fixture): Promise<Record<string, Client>> {
  const { editRoomName } = await import('../editRoom');
  const [a, b, v, x] = await Promise.all([client(port, f.owner), client(port, f.editor), client(port, f.viewer), client(port, f.outsider)]);
  const ja = await join(a, f.edit);
  t('owner joins and may edit', ja.ok === true && ja.canEdit === true, ja);
  const jb = await join(b, f.edit);
  t('editor joins, sees the owner', jb.ok === true && jb.canEdit === true && (jb.people as Array<{ name: string }>).some((p) => p.name === 'Olive Owner'), jb);
  const jv = await join(v, f.edit);
  t('viewer joins read only', jv.ok === true && jv.canEdit === false && jv.role === 'viewer', jv);
  t('outsider refused', (await join(x, f.edit)).ok === false);
  t('trashed edit refused', (await join(a, f.trashed)).ok === false);
  t('bad id refused by the payload rule', (await join(a, 'nope')).ok === false);
  t('room is per workspace and edit', editRoomName({ workspaceId: f.ws }, f.edit) === `edit:${String(f.ws)}:${f.edit}` && editRoomName({ userId: f.owner }, f.edit) === `edit:u${f.owner}:${f.edit}`);
  await pause(100);
  t('the others hear a joiner', count(a, 'edit:here') === 2 && count(x, 'edit:here') === 0);
  return { a, b, v, x };
}

async function presence(c: Record<string, Client>, f: Fixture): Promise<void> {
  c.b.socket.emit('edit:presence', { editId: f.edit, at: 12.5, from: 3, to: 7, doing: 'captions', note: 'junk' });
  await pause(150);
  const seen = last(c.a, 'edit:presence')?.peer as Record<string, unknown> | undefined;
  t('presence reaches the others', seen?.at === 12.5 && seen?.from === 3 && seen?.to === 7 && seen?.doing === 'captions' && seen?.name === 'Maya Editor', seen);
  t('presence never carries unknown fields', seen !== undefined && !('note' in seen));
  t('presence not sent to the outsider', count(c.x, 'edit:presence') === 0);
  c.b.socket.emit('edit:presence', { editId: f.edit, doing: 'hack the planet' });
  await pause(150);
  t('a word off the list is dropped', (last(c.a, 'edit:presence')?.peer as Record<string, unknown>)?.doing === undefined);
  const before = count(c.a, 'edit:presence');
  for (let i = 0; i < 60; i++) c.b.socket.emit('edit:presence', { editId: f.edit, at: i });
  await pause(800);
  const burst = count(c.a, 'edit:presence') - before;
  t('a burst is rate limited', burst > 0 && burst <= 20, burst);
  c.x.socket.emit('edit:presence', { editId: f.edit, at: 1 });
  await pause(100);
  t('an outsider cannot send presence into the room', count(c.a, 'edit:presence') === before + burst);
}

interface Res { statusCode: number; body: Record<string, unknown> }
async function put(userId: string, editId: string, body: Record<string, unknown>): Promise<Res> {
  const { saveEdit } = await import('../../controllers/editController');
  const res = { statusCode: 200, body: {} as Record<string, unknown>, status(n: number) { this.statusCode = n; return this; }, json(b: Record<string, unknown>) { this.body = b; return this; } };
  const req = { user: { userId }, params: { id: editId }, body, headers: {} };
  await saveEdit(req as never, res as never);
  return res;
}

async function saves(c: Record<string, Client>, f: Fixture): Promise<void> {
  const first = await put(f.editor, f.edit, { name: 'Maya cut', rev: 1, saveId: 's1' });
  t('first save on rev 1 lands', first.statusCode === 200 && first.body.rev === 2, first.body);
  const second = await put(f.owner, f.edit, { name: 'Olive cut', rev: 1, saveId: 's2' });
  const theirs = second.body.edit as { rev?: number; name?: string } | undefined;
  t('a save on a stale rev is 409 with the stored edit', second.statusCode === 409 && theirs?.rev === 2 && theirs?.name === 'Maya cut', second.body);
  const forced = await put(f.owner, f.edit, { name: 'Forced', rev: 1, force: true });
  t('force no longer overwrites a newer save', forced.statusCode === 409, forced.body);
  const viewer = await put(f.viewer, f.edit, { name: 'Viewer', rev: 2 });
  t('a viewer cannot save', viewer.statusCode === 404, viewer.statusCode);
  const merged = await put(f.owner, f.edit, { name: 'Olive cut', rev: 2 });
  t('the save after merging lands on top', merged.statusCode === 200 && merged.body.rev === 3);
  await pause(200);
  const saved = last(c.v, 'edit:saved');
  t('everyone in the room hears of a save, with who made it', saved?.rev === 3 && (saved?.by as { name?: string })?.name === 'Olive Owner' && saved?.renamed === true, saved);
  t('the outsider hears nothing', count(c.x, 'edit:saved') === 0);
}

async function membership(io: Server, c: Record<string, Client>, f: Fixture): Promise<void> {
  const { Workspace } = await import('../../models/Workspace');
  const { recheckEditRooms } = await import('../editRoom');
  await Workspace.updateOne({ _id: f.ws, 'members.userId': new mongoose.Types.ObjectId(f.editor) }, { $set: { 'members.$.role': 'viewer' } });
  await recheckEditRooms(f.editor, io);
  await pause(150);
  t('demoted editor is told at once', (last(c.b, 'edit:access') as { canEdit?: boolean } | undefined)?.canEdit === false);
  await Workspace.updateOne({ _id: f.ws }, { $pull: { members: { userId: new mongoose.Types.ObjectId(f.viewer) } } });
  await recheckEditRooms(f.viewer, io);
  await pause(150);
  t('removed member leaves the room at once', count(c.v, 'edit:gone') === 1 && count(c.a, 'edit:left') >= 1);
  const beforeV = count(c.v, 'edit:presence');
  c.a.socket.emit('edit:presence', { editId: f.edit, at: 2 });
  await pause(150);
  t('the removed member gets no more presence', count(c.v, 'edit:presence') === beforeV);
  // Removed without the push (another path): the next presence message finds out.
  await Workspace.updateOne({ _id: f.ws }, { $pull: { members: { userId: new mongoose.Types.ObjectId(f.editor) } } });
  c.b.socket.emit('edit:presence', { editId: f.edit, at: 4 });
  await pause(200);
  t('access is re-checked on every presence message', count(c.b, 'edit:gone') === 1);
  const beforeB = count(c.b, 'edit:saved');
  await put(f.owner, f.edit, { name: 'After', rev: 3 });
  await pause(150);
  t('nor saves', count(c.b, 'edit:saved') === beforeB);
}

async function main(): Promise<void> {
  await openCheckDb('edit-room');
  const f = await seed();
  const s = await server();
  try {
    const c = await joins(s.port, f);
    await presence(c, f);
    await saves(c, f);
    await membership(s.io, c, f);
    Object.values(c).forEach((x) => x.socket.close());
  } finally {
    s.close();
    await closeCheckDb();
  }
  process.stdout.write(`edit-room-db: ${passed} passed, ${failed} failed\n`);
  process.exit(failed ? 1 : 0);
}

void main().catch((error: unknown) => { process.stdout.write(`edit-room-db crashed: ${(error as Error).stack}\n`); process.exit(1); });
