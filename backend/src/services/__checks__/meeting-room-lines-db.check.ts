/**
 * Breakout room privacy of a meeting's transcript (security review 2026-12-18,
 * utils/meetingRoomLines.ts), against a real Mongo, a throwaway Redis and a
 * real Socket.io server with real clients:
 *
 * - live: a line said in room A reaches the people in room A and the crew
 *   (host, co-host) only; a guest in room B or the main room never receives it;
 *   a main-room line reaches everyone; no pushed line carries its audience
 * - fetch: the live transcript (GET /api/meetings/session/:id), the meeting page
 *   after the call (GET /api/meetings/:id) and its notes give a guest only the
 *   main room and the rooms they were in; the crew get every line
 * - moving: someone moved into room A reads its lines from then on, never what
 *   was said there before (Zoom shows no history)
 *
 * Socket rooms are joined as the app joins them (join-studio puts a socket in
 * studio:<id>, the crew also in studio:<id>:control; SocketContext joins user:<id>).
 *
 *   run:   npx tsx src/services/__checks__/meeting-room-lines-db.check.ts
 *   needs: CHECK_MONGO_URI's server and redis-server on PATH (its own throwaway instance).
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import { Server } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { checkDbUri, closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; process.stdout.write(`ok   ${name}\n`); return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}\n`);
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

process.env.MONGODB_URI = checkDbUri('meeting-room-lines');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';

interface Line { id: string; text: string; room?: string; audience?: unknown }
interface Client { socket: ClientSocket; got: Line[] }
interface Answer { status: number; body: Record<string, unknown> }
type Handler = (req: Request, res: Response) => Promise<void>;

async function call(handler: Handler, userId: string, params: Record<string, string>, body: Record<string, unknown> = {}): Promise<Answer> {
  const out: Answer = { status: 200, body: {} };
  const res = { status(code: number) { out.status = code; return res; }, json(body: Record<string, unknown>) { out.body = body; return res; } };
  await handler({ params, body, query: {}, headers: {}, user: { userId } } as unknown as Request, res as unknown as Response);
  return out;
}

/** A Socket.io server whose sockets sit in the rooms the app puts them in. */
async function socketServer(sessionId: string, crew: ReadonlySet<string>): Promise<{ port: number; close: () => void }> {
  const { setSocketRef } = await import('../socketRef');
  const httpServer = http.createServer();
  const io = new Server(httpServer);
  io.on('connection', (socket) => {
    const userId = String((socket.handshake.auth as { userId?: string }).userId);
    void socket.join([`user:${userId}`, `studio:${sessionId}`, ...(crew.has(userId) ? [`studio:${sessionId}:control`] : [])]);
  });
  setSocketRef(io);
  return new Promise((resolve) => {
    httpServer.listen(0, '127.0.0.1', () => resolve({ port: (httpServer.address() as net.AddressInfo).port, close: () => { void io.close(); httpServer.close(); } }));
  });
}

function client(port: number, userId: string): Promise<Client> {
  const socket = connect(`http://127.0.0.1:${port}`, { auth: { userId }, transports: ['websocket'], forceNew: true });
  const c: Client = { socket, got: [] };
  socket.on('meeting:lines', (p: { lines?: Line[] }) => { c.got.push(...(p.lines ?? [])); });
  return new Promise((resolve) => socket.on('connect', () => resolve(c)));
}

const texts = (ls: ReadonlyArray<Line>) => ls.map((l) => l.text).sort().join('|');
const words = (text: string, at: number) => [{ start: at, end: at + 500, text }];

interface NotesCtx { meetingId: string; host: string; cohost: string; ana: string; bea: string; notesCtl: typeof import('../../controllers/meetingNotesController') }

/**
 * Security review 2026-12-18 (second finding): AI or hand-written notes may draw on any room whatever line
 * they cite. A reader who was not in room B never sees an item, a summary sentence, a follow-up, an agent
 * item or a memory sourced from room B; the crew see the notes as written.
 */
async function writtenNotesStayInTheirRooms(c: NotesCtx): Promise<void> {
  const { default: Meeting } = await import('../../models/Meeting');
  const { default: MeetingMemory } = await import('../../models/MeetingMemory');
  const { draftInputOf } = await import('../meetingFollowUp');
  const { notesIn } = await import('../connectors/agentState');
  const { syncMeetingMemory } = await import('../meetingMemory');
  const { isMeetingCrew } = await import('../meetingReaders');
  const m = await Meeting.findById(c.meetingId);
  if (!m) throw new Error('meeting gone');
  const lineOf = (needle: string) => m.lines.find((l) => l.text.includes(needle))?.id;
  await Meeting.updateOne({ _id: m._id }, { $set: { memoryOn: [c.ana, c.cohost], notes: {
    summary: 'Room B decided the hidden launch.', source: 'ai', writtenAt: new Date(),
    decisions: [{ id: 'd-ai-0', text: 'Ship the hidden launch from room B', lineId: lineOf('main room') }],
    actions: [{ id: 'a-ai-0', text: 'Bea prepares the hidden launch', lineId: lineOf('room B'), done: false }, { id: 'a-ai-1', text: 'Hidden item without a line', done: false }],
  } } });
  const fresh = await Meeting.findById(m._id);
  if (!fresh) throw new Error('meeting gone');
  const notes = async (u: string) => JSON.stringify((await call(c.notesCtl.getNotes, u, { id: c.meetingId })).body.notes ?? {});
  const leaks = (text: string) => /[Hh]idden|room B|B \(Bea\)/.test(text);
  const anaNotes = await notes(c.ana);
  check(!leaks(anaNotes), 'notes: Ana sees no item, summary or sentence sourced from room B', anaNotes);
  check(leaks(await notes(c.host)) && (await notes(c.host)).includes('Room B decided'), 'notes: the host sees the notes as written');
  check(leaks(await notes(c.cohost)), 'notes: a co-host sees the notes as written');
  check((await call(c.notesCtl.patchAction, c.ana, { id: c.meetingId, actionId: 'a-ai-0' }, { done: true })).status === 403, 'notes: Ana cannot tick an item she cannot see');
  const draft = JSON.stringify(await draftInputOf(fresh));
  check(!leaks(draft), 'follow-up: the email draft (sent to everyone) holds nothing from a room', draft);
  // The crew (host and co-hosts) read every room everywhere (owner decision 2026-12-18), agent items included.
  check(!(await isMeetingCrew(fresh, c.ana)) && await isMeetingCrew(fresh, c.cohost) && await isMeetingCrew(fresh, c.host), 'the crew is the host and the co-hosts');
  check(!leaks(JSON.stringify(notesIn(fresh, c.ana, await isMeetingCrew(fresh, c.ana)))), 'agent: Ana\'s tools see nothing from room B');
  check(leaks(JSON.stringify(notesIn(fresh, c.host, await isMeetingCrew(fresh, c.host)))), 'agent: the host\'s tools see the notes as written');
  check(leaks(JSON.stringify(notesIn(fresh, c.cohost, await isMeetingCrew(fresh, c.cohost)))), 'agent: a co-host\'s tools see the notes as written');
  await syncMeetingMemory(c.meetingId, { only: c.ana });
  const kept = await MeetingMemory.find({ userId: new mongoose.Types.ObjectId(c.ana), meetingId: m._id }).lean();
  check(!leaks(JSON.stringify(kept.map((k) => k.text))), 'memory: Ana keeps nothing from room B', kept.map((k) => k.text));
  // Room B's only speaker asked not to be remembered: the room is still hidden from Ana (visibility is read before the quiet filter).
  await Meeting.updateOne({ _id: m._id }, { $set: { unremembered: [c.bea] } });
  await syncMeetingMemory(c.meetingId, { only: c.ana });
  const keptQuiet = await MeetingMemory.find({ userId: new mongoose.Types.ObjectId(c.ana), meetingId: m._id }).lean();
  check(!leaks(JSON.stringify(keptQuiet.map((k) => k.text))), 'memory: room B spoken only by quiet people still never reaches Ana', keptQuiet.map((k) => k.text));
  // A co-host keeps every room in memory, as the host does.
  await syncMeetingMemory(c.meetingId, { only: c.cohost });
  const keptCo = await MeetingMemory.find({ userId: new mongoose.Types.ObjectId(c.cohost), meetingId: m._id }).lean();
  check(leaks(JSON.stringify(keptCo.map((k) => k.text))), 'memory: a co-host keeps what was said in every room', keptCo.map((k) => k.text));
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('meeting-room-lines');
  let close = () => undefined as void;
  const clients: Client[] = [];
  try {
    const { default: Session } = await import('../../models/Session');
    const { default: User } = await import('../../models/User');
    const { default: Meeting } = await import('../../models/Meeting');
    const br = await import('../breakouts');
    const rules = await import('../../utils/breakouts');
    const { saveLines } = await import('../meetingLive');
    const ctl = await import('../../controllers/meetingController');
    const notesCtl = await import('../../controllers/meetingNotesController');
    await Session.init();

    const user = async (name: string) => String((await User.create({ name, email: `${name.replace(/\W/g, '').toLowerCase()}-${Date.now()}@example.test`, provider: 'local', emailVerified: true, password: 'Check-only-1' }))._id);
    const [host, cohost, ana, bea, ben, dan] = await Promise.all(['Host', 'Co Host', 'Ana', 'Bea', 'Ben', 'Dan'].map(user));
    const guest = (userId: string, name: string) => ({ userId, name, role: 'guest' });
    const s = await Session.create({
      userId: host, name: 'Rooms meeting', kind: 'meeting', date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'active', projectId: new mongoose.Types.ObjectId(),
      crew: [{ userId: cohost, name: 'Co Host', role: 'producer' }, guest(ana, 'Ana'), guest(bea, 'Bea'), guest(ben, 'Ben'), guest(dan, 'Dan')],
    });
    const sid = String(s._id);
    const people = [host, cohost, ana, bea, ben, dan].map((userId, i) => ({ userId, name: ['Host', 'Co Host', 'Ana', 'Bea', 'Ben', 'Dan'][i] }));
    const meeting = await Meeting.create({ sessionId: sid, userId: host, name: 'Rooms meeting', startedAt: new Date(), status: 'live', people });

    // Room A: Ana; room B: Bea; Ben and Dan in the main room; nobody's crew visits.
    await br.changeBreakouts(sid, () => rules.createDraft(sid, ['A', 'B'], {}));
    await br.changeBreakouts(sid, (cur) => (cur ? rules.movePerson(cur, ana, 'r1') : { ok: false, message: 'none' }));
    await br.changeBreakouts(sid, (cur) => (cur ? rules.movePerson(cur, bea, 'r2') : { ok: false, message: 'none' }));
    await br.changeBreakouts(sid, (cur, now) => (cur ? rules.openRooms(cur, now, false) : { ok: false, message: 'none' }));

    const srv = await socketServer(sid, new Set([host, cohost]));
    close = srv.close;
    const [cHost, cCo, cAna, cBea, cBen, cDan] = await Promise.all([host, cohost, ana, bea, ben, dan].map((u) => client(srv.port, u)));
    clients.push(cHost, cCo, cAna, cBea, cBen, cDan);

    await saveLines(meeting, ana, 'Ana', words('secret of room A', 1000));
    await saveLines(meeting, bea, 'Bea', words('secret of room B', 2000));
    await saveLines(meeting, ben, 'Ben', words('main room words', 3000));
    await pause(400);

    check(texts(cAna.got) === 'main room words|secret of room A', 'live: Ana (room A) gets room A and the main room', texts(cAna.got));
    check(texts(cBea.got) === 'main room words|secret of room B', 'live: Bea (room B) never gets room A', texts(cBea.got));
    check(texts(cBen.got) === 'main room words', 'live: Ben (main room) gets no room\'s lines', texts(cBen.got));
    check(texts(cHost.got) === 'main room words|secret of room A|secret of room B', 'live: the host gets every room', texts(cHost.got));
    check(texts(cCo.got) === texts(cHost.got), 'live: a co-host gets every room');
    check(cHost.got.every((l) => l.audience === undefined) && cAna.got.every((l) => l.audience === undefined), 'live: no pushed line carries its audience');
    check(cAna.got.find((l) => l.text.includes('room A'))?.room === 'A', 'live: a room line says its room');

    const live = async (u: string) => ((await call(ctl.getLiveMeeting, u, { sessionId: sid })).body.meeting as { lines: Line[] }).lines;
    check(texts(await live(ana)) === 'main room words|secret of room A', 'fetch: Ana reads room A and the main room', await call(ctl.getLiveMeeting, ana, { sessionId: sid }));
    check(!texts(await live(bea)).includes('room A'), 'fetch: Bea never reads room A');
    check(texts(await live(ben)) === 'main room words', 'fetch: Ben reads the main room only');
    check(texts(await live(cohost)).split('|').length === 3, 'fetch: the co-host reads every room');
    check((await live(host)).every((l) => l.audience === undefined), 'fetch: no line carries its audience');

    // Dan moves into room A: from now on, never before.
    await br.changeBreakouts(sid, (cur) => (cur ? rules.movePerson(cur, dan, 'r1') : { ok: false, message: 'none' }));
    check(!texts(await live(dan)).includes('room A'), 'moved: Dan does not read what room A said before he came');
    await saveLines(meeting, ana, 'Ana', words('later in room A', 4000));
    await pause(400);
    check(texts(cDan.got).includes('later in room A') && !texts(cDan.got).includes('secret of room A'), 'moved: Dan gets room A from then on', texts(cDan.got));
    check(texts(await live(dan)).includes('later in room A'), 'moved: and reads it later');
    check(!texts(cBea.got).includes('later'), 'moved: room B still never hears room A');

    // After the call: the meeting page and its notes.
    await Meeting.updateOne({ _id: meeting._id }, { $set: { status: 'ended', endedAt: new Date() } });
    const page = async (u: string) => ((await call(ctl.getMeeting, u, { id: String(meeting._id) })).body.meeting as { lines: Line[] } | undefined)?.lines ?? [];
    check(!texts(await page(ana)).includes('room B') && texts(await page(ana)).includes('secret of room A'), 'after: Ana reads room A, not room B');
    check(texts(await page(ben)) === 'main room words', 'after: Ben reads the main room only', await call(ctl.getMeeting, ben, { id: String(meeting._id) }));
    check(texts(await page(cohost)).split('|').length === 4, 'after: a co-host reads every room');
    check(texts(await page(host)).split('|').length === 4, 'after: the host reads every room');
    const notes = async (u: string) => JSON.stringify((await call(notesCtl.getNotes, u, { id: String(meeting._id) })).body.notes ?? {});
    check(!(await notes(ben)).includes('Breakout rooms: A') && !(await notes(ben)).includes('room A'), 'after: Ben\'s notes say nothing of the rooms', await notes(ben));
    check((await notes(host)).includes('Breakout rooms: A (Ana); B (Bea).'), 'after: the host\'s notes name every room');
    await writtenNotesStayInTheirRooms({ meetingId: String(meeting._id), host, cohost, ana, bea, notesCtl });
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
