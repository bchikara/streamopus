/**
 * Recording a meeting end to end against a real Mongo and a real Bull queue,
 * with LiveKit Egress played by the in-process stub (EGRESS_STUB,
 * services/egressStub.ts) whose file writer is replaced so nothing touches
 * storage:
 *
 *   Record (controllers/meetingRoomController.ts postRecord) -> egress start ->
 *   Session.programRecording + the meeting's Recording, bound to its session
 *   -> Stop -> egress stop -> program-recording queue -> Track + Recording
 *   ready -> the Library meeting page's `video` (GET /api/meetings/:id) and the
 *   Library item (GET /api/library/:sessionId)
 *
 * - only the host and co-hosts record (guest 403, stranger 404, a show 404)
 * - everyone is told once: one chat line on start, one on stop, none for a
 *   stop with nothing running or a second start
 * - failures: the egress refusing to start (502, nothing left behind), the
 *   take failing to register after the egress started (500, claim given back,
 *   egress stopped, no empty Recording), the file never written (Recording
 *   'error', the page says failed)
 * - the meeting ending while recording (endMeetingRecording, what End, the
 *   host not coming back and the empty room call) stops and saves it once
 * - plain calls (no notes): GET /api/meetings lists one only when recorded,
 *   with its recording's Library key for those who may open the show; the
 *   detail says notes off; a recording in the Trash takes it off the list
 * - the bug this guards: a recorded meeting's page said "No audio or video was
 *   saved" because the stop could never join a Recording (none was made at the
 *   start); an unrecorded meeting still says so ('none')
 *
 *   run:   npx tsx src/services/__checks__/meeting-recording-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI's server). Own database
 *          (utils/__checks__/checkDb) and its own throwaway redis-server.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import mongoose from 'mongoose';
import type { Request, Response } from 'express';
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
    srv.listen(0, () => { const port = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(port)); });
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

process.env.MONGODB_URI = checkDbUri('meeting-recording');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';
process.env.EMAIL_MODE = 'outbox';
process.env.EGRESS_STUB = 'true';
process.env.EGRESS_TEMPLATE_URL = '';
// Storage "configured" so Record is allowed; the stub's file writer is replaced, so nothing is sent there.
process.env.R2_ENDPOINT = 'http://127.0.0.1:9';
process.env.R2_ACCESS_KEY_ID = 'check-only';
process.env.R2_SECRET_ACCESS_KEY = 'check-only';
process.env.R2_BUCKET_NAME = 'check-only';

interface Answer { status: number; body: Record<string, unknown> }
type Handler = (req: Request, res: Response) => Promise<void>;

async function call(handler: Handler, i: { userId?: string; params?: Record<string, string>; body?: unknown }): Promise<Answer> {
  const out: Answer = { status: 200, body: {} };
  const res = {
    status(code: number) { out.status = code; return res; },
    json(body: Record<string, unknown>) { out.body = body; return res; },
    setHeader() { return res; },
    locals: {} as Record<string, unknown>,
  };
  const req = { params: i.params ?? {}, body: i.body ?? {}, query: {}, headers: {}, cookies: {}, ip: '127.0.0.1', method: 'GET', get: () => undefined, user: i.userId ? { userId: i.userId } : undefined };
  await handler(req as unknown as Request, res as unknown as Response);
  return out;
}

async function until(what: () => Promise<boolean>, ms = 20_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await what()) return true; await pause(200); }
  return false;
}

type Video = { state: string; libraryKey: string | null };

/** The three ways a meeting ends call endMeetingRecording (they run on sockets and timers, so they are read, not driven). */
function endPathsWired(): void {
  const src = (p: string) => readFileSync(path.join(__dirname, '..', '..', p), 'utf8');
  check(/endMeetingRecording\(sessionId, io\)/.test(src('socket/handlers/sessionHandlers.ts')), 'End (end-session) stops a meeting recording');
  check(/endMeetingRecording\(sessionId, io\)/.test(src('services/hostPresence.ts')), 'the host not coming back stops a meeting recording');
  check(/endMeetingRecording\(sessionId, io\)/.test(src('socket/handlers/sharedState.ts')), 'the room left empty stops a meeting recording');
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('meeting-recording');
  try {
    const { default: Session } = await import('../../models/Session');
    const { default: User } = await import('../../models/User');
    const { default: Meeting } = await import('../../models/Meeting');
    const { default: ChatMessage } = await import('../../models/ChatMessage');
    const { Project, Recording } = await import('../../models/Project');
    const { Track } = await import('../../models/Track');
    const room = await import('../../controllers/meetingRoomController');
    const { getMeeting, listMeetings } = await import('../../controllers/meetingController');
    const { getLibraryItem } = await import('../../controllers/libraryController');
    const { endMeetingRecording } = await import('../../services/meetingRecording');
    const { fakeEgress } = await import('../../services/egressStub');
    await import('../../queues/programRecordingQueue');
    await Session.init();

    const stub = fakeEgress();
    stub.fileWriter = async () => ({ size: 4321, durationMs: 3000 });

    const person = async (name: string) => User.create({ name, email: `${name.replace(/\W/g, '').toLowerCase()}-${Date.now()}@example.test`, provider: 'local', emailVerified: true, password: 'Check-only-1' });
    const host = await person('Host');
    const guest = await person('Gail Guest');
    const cohost = await person('Cora Cohost');
    const hostId = String(host._id);
    const show = await Project.create({ userId: host._id, name: 'Team meetings' });
    const mk = async (name: string, kind: 'meeting' | 'show' = 'meeting', notesOn = true) => {
      const s = await Session.create({
        userId: host._id, name, kind, date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'active', projectId: show._id,
        crew: [{ userId: guest._id, name: 'Gail Guest', role: 'guest', joinedAt: new Date() }, { userId: cohost._id, name: 'Cora Cohost', role: 'producer', joinedAt: new Date() }],
      });
      const m = await Meeting.create({ sessionId: s._id, userId: host._id, name, status: 'ended', notesOn, startedAt: new Date(), endedAt: new Date(), people: [{ userId: String(guest._id), name: 'Gail Guest' }], lines: [] });
      return { sid: String(s._id), mid: String(m._id) };
    };
    const record = (userId: string, sid: string, on: unknown) => call(room.postRecord, { userId, params: { id: sid }, body: { on } });
    const lines = (sid: string) => ChatMessage.find({ sessionId: sid, type: 'system' }).sort({ timestamp: 1 }).lean().then((r) => r.map((x) => x.message));
    const videoOf = async (mid: string, userId = hostId) => (await call(getMeeting, { userId, params: { id: mid } })).body.video as Video;
    const sessionOf = (sid: string) => Session.findById(sid).lean();

    // Who may record.
    const a = await mk('Weekly sync');
    check((await record(String(guest._id), a.sid, true)).status === 403, 'a guest cannot record');
    check((await record(String(new mongoose.Types.ObjectId()), a.sid, true)).status === 404, 'a stranger gets 404');
    check((await record(hostId, a.sid, 'yes')).status === 400, 'on must be true or false');
    const showS = await mk('A show', 'show');
    check((await record(hostId, showS.sid, true)).status === 404, 'a show has no meeting recording');

    // Unrecorded: the page keeps saying nothing was saved.
    check((await videoOf(a.mid)).state === 'none', 'an unrecorded meeting says no video was saved');

    // Stop with nothing running.
    const idle = await record(hostId, a.sid, false);
    check(idle.status === 200 && idle.body.recording === false && (await lines(a.sid)).length === 0, 'stop without start: fine, nobody told', idle);

    // The egress refuses to start.
    const realStart = stub.startRoomCompositeEgress.bind(stub);
    stub.startRoomCompositeEgress = async () => { throw new Error('no egress worker'); };
    const refused = await record(hostId, a.sid, true);
    stub.startRoomCompositeEgress = realStart;
    check(refused.status === 502, 'egress refusing to start: 502', refused);
    check(!(await sessionOf(a.sid))?.programRecording?.egressId && (await Recording.countDocuments({ sessionId: a.sid })) === 0 && (await lines(a.sid)).length === 0, 'egress refusing to start: nothing claimed, saved or announced');

    // The take cannot be registered after the egress started.
    const realCreate = Recording.create.bind(Recording);
    (Recording as unknown as { create: unknown }).create = async () => { throw new Error('write refused'); };
    const unregistered = await record(hostId, a.sid, true);
    (Recording as unknown as { create: unknown }).create = realCreate;
    const leftover = (await stub.listEgress({ roomName: a.sid })).filter((e) => e.status <= 1);
    check(unregistered.status === 500 && !(await sessionOf(a.sid))?.programRecording?.egressId, 'take not registered: 500 and the claim given back', unregistered);
    check(leftover.length === 0 && (await Recording.countDocuments({ sessionId: a.sid })) === 0, 'take not registered: the egress is stopped, no empty Recording');

    // Host records.
    const on = await record(hostId, a.sid, true);
    const s1 = await sessionOf(a.sid);
    const rec = await Recording.findOne({ sessionId: a.sid }).lean();
    check(on.status === 200 && on.body.recording === true && Boolean(s1?.programRecording?.egressId), 'the host starts recording', on);
    check(Boolean(rec) && String(rec?.projectId) === String(show._id) && rec?.tempRecordingId === s1?.programRecording?.recordingId, "the meeting's Recording exists from the start, in its show, bound to its session");
    check((rec as { takeParts?: Record<string, { status: string }> } | null)?.takeParts?.program?.status === 'assembling' && rec?.status === 'processing', 'it reads processing while recording');
    const roomView = await call(room.getMeetingRoom, { userId: String(guest._id), params: { id: a.sid } });
    check((roomView.body.room as { recording: boolean }).recording === true, 'everyone in the room sees Recording');
    check((await lines(a.sid)).join('|') === 'Host started recording', 'the chat says who started recording', await lines(a.sid));
    const again = await record(String(cohost._id), a.sid, true);
    check(again.status === 200 && (await Recording.countDocuments({ sessionId: a.sid })) === 1 && (await lines(a.sid)).length === 1, 'a second Record changes nothing and says nothing');
    check((await videoOf(a.mid)).state === 'recording', 'the meeting page says it is being recorded');

    // A co-host stops; the queue attaches the file.
    const off = await record(String(cohost._id), a.sid, false);
    check(off.status === 200 && !(await sessionOf(a.sid))?.programRecording?.egressId, 'a co-host stops recording', off);
    check((await lines(a.sid)).join('|') === 'Host started recording|Cora Cohost stopped recording', 'the chat says who stopped', await lines(a.sid));
    check((await record(hostId, a.sid, false)).status === 200 && (await lines(a.sid)).length === 2, 'a second Stop says nothing');
    const ready = await until(async () => (await Recording.findById(rec?._id).lean())?.status === 'ready');
    const track = await Track.findOne({ recordingId: rec?._id, sourceId: 'program' }).lean();
    check(ready && Boolean(track) && track?.size === 4321 && track?.s3Key === s1?.programRecording?.key, 'the file is attached as a track and the recording is ready', track);
    const hostVideo = await videoOf(a.mid);
    check(hostVideo.state === 'ready' && hostVideo.libraryKey === a.sid, 'the meeting page links the host to the recording (was: "No audio or video was saved")', hostVideo);
    const guestVideo = await videoOf(a.mid, String(guest._id));
    check(guestVideo.state === 'ready' && guestVideo.libraryKey === null, 'someone who was in it is told it was recorded, with no link into the host\'s show', guestVideo);
    const lib = await call(getLibraryItem, { userId: hostId, params: { key: a.sid } });
    const takes = (lib.body.item as { takes?: Array<{ tracks: unknown[] }> } | undefined)?.takes ?? [];
    check(lib.status === 200 && takes.length === 1 && takes[0].tracks.length === 1, 'the Library shows the meeting recording', lib.body);
    check((await call(getLibraryItem, { userId: String(guest._id), params: { key: a.sid } })).status === 404, 'a guest cannot open it in the Library');

    // The meeting ends while recording.
    const b = await mk('Ends while recording');
    await record(hostId, b.sid, true);
    await Promise.all([endMeetingRecording(b.sid, null), endMeetingRecording(b.sid, null)]);
    check(!(await sessionOf(b.sid))?.programRecording?.egressId, 'ending the meeting stops the recording');
    check((await lines(b.sid)).join('|') === 'Host started recording|Recording stopped', 'two end paths at once announce the stop once', await lines(b.sid));
    check(await until(async () => (await Recording.findOne({ sessionId: b.sid }).lean())?.status === 'ready'), 'a meeting ended while recording is saved');
    await endMeetingRecording(showS.sid, null);
    check((await lines(showS.sid)).length === 0, 'ending something that is not recording says nothing');

    // The file is never written.
    const c = await mk('File lost');
    stub.fileWriter = async () => { throw new Error('disk full'); };
    await record(hostId, c.sid, true);
    await record(hostId, c.sid, false);
    check(await until(async () => (await Recording.findOne({ sessionId: c.sid }).lean())?.status === 'error'), 'a file that is never written marks the recording failed');
    check((await videoOf(c.mid)).state === 'failed', 'the meeting page says the recording failed');

    // Plain calls ("Just a call", no notes): listed in Meetings only when recorded, with the way to the recording.
    stub.fileWriter = async () => ({ size: 4321, durationMs: 3000 });
    const plainRec = await mk('Call recorded', 'meeting', false);
    const plainBare = await mk('Call not recorded', 'meeting', false);
    await record(hostId, plainRec.sid, true);
    await endMeetingRecording(plainRec.sid, null);
    const plainDetail = await call(getMeeting, { userId: hostId, params: { id: plainRec.mid } });
    check((plainDetail.body.meeting as { notesOn?: boolean }).notesOn === false && ['saving', 'ready'].includes((plainDetail.body.video as Video).state), 'a recorded plain call reads notes off and recorded', plainDetail.body.video);
    check((await videoOf(plainRec.mid)).libraryKey === plainRec.sid, "a recorded plain call links the host to the recording");
    type Row = { id: string; notes: boolean; recorded: boolean; recordingKey: string | null };
    const listed = async (userId: string) => ((await call(listMeetings, { userId })).body.meetings as Row[]);
    const hostRows = await listed(hostId);
    const recRow = hostRows.find((r) => r.id === plainRec.mid);
    check(Boolean(recRow) && recRow?.notes === false && recRow.recorded && recRow.recordingKey === plainRec.sid, 'Meetings lists a recorded plain call with its recording', recRow);
    check(!hostRows.some((r) => r.id === plainBare.mid), 'Meetings leaves out a plain call that kept nothing');
    const notesRow = hostRows.find((r) => r.id === a.mid);
    check(Boolean(notesRow) && notesRow?.notes === true && notesRow.recorded && notesRow.recordingKey === a.sid, 'a recorded meeting with notes is listed as recorded', notesRow);
    await Meeting.updateOne({ _id: plainRec.mid }, { $addToSet: { sharedWith: String(guest._id) } });
    const guestRow = (await listed(String(guest._id))).find((r) => r.id === plainRec.mid);
    check(Boolean(guestRow) && guestRow?.recordingKey === null, 'someone who may not open the show gets no recording link', guestRow);
    await Recording.updateMany({ sessionId: plainRec.sid }, { $set: { deletedAt: new Date() } });
    check(!(await listed(hostId)).some((r) => r.id === plainRec.mid), 'a plain call whose recording is in the Trash is no longer listed');

    endPathsWired();
  } finally {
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
