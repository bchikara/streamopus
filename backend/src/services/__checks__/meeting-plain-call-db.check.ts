/**
 * Plain calls ("Just a call", tracker mtg-plain-call) against a real local
 * Mongo. Route handlers are called directly with a request as Express builds
 * it, so every rule is proved at the server:
 *
 * - a new meeting booking starts plain unless 'on' is chosen; older sessions
 *   (unset) keep notes on; repeating bookings carry the choice to every date
 * - a plain call: no audio taken (409 notes-off), no assistant (GET, ask,
 *   settings), no AI lines on the join page, not listed after it ends
 * - turning notes on: host and producers only (a guest 403), on:false refused,
 *   the workspace policy still wins (transcribe off = 403), announced once in
 *   the chat even when pressed twice, the join page then says transcribed
 *
 *   run:   npx tsx src/services/__checks__/meeting-plain-call-db.check.ts
 *   needs: a mongod (CHECK_MONGO_URI or localhost:27017; a database of its own,
 *          utils/__checks__/checkDb) and Redis for the queues the app loads.
 *          No audio is ever sent to a transcriber.
 */
import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import { closeCheckDb, openCheckDb } from '../../utils/__checks__/checkDb';
import type { Request, Response } from 'express';

let failed = 0;
let passed = 0;
function check(ok: boolean, name: string, detail?: unknown): void {
  if (ok) { passed++; return; }
  failed++;
  process.stdout.write(`FAIL ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail).slice(0, 400)}`}\n`);
}

type Handler = (req: Request, res: Response) => Promise<void> | void;
interface Reply { status: number; body: Record<string, unknown> }

async function call(h: Handler, user: string, opts: { params?: Record<string, string>; body?: unknown; query?: Record<string, string>; headers?: Record<string, string> } = {}): Promise<Reply> {
  const out: Reply = { status: 200, body: {} };
  const res = {
    status(n: number) { out.status = n; return res; },
    json(b: Record<string, unknown>) { out.body = b; return res; },
  };
  const req = { user: user ? { userId: user } : undefined, params: opts.params ?? {}, body: opts.body, query: opts.query ?? {}, headers: opts.headers ?? {}, method: 'POST' };
  await h(req as unknown as Request, res as unknown as Response);
  return out;
}

const AUDIO = Buffer.alloc(400, 1);
const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

async function main(): Promise<void> {
  await openCheckDb('meeting-plain-call');
  const User = (await import('../../models/User')).default;
  const Session = (await import('../../models/Session')).default;
  const Meeting = (await import('../../models/Meeting')).default;
  const ChatMessage = (await import('../../models/ChatMessage')).default;
  const { Workspace } = await import('../../models/Workspace');
  const { Project } = await import('../../models/Project');
  const mc = await import('../../controllers/meetingController');
  const ac = await import('../../controllers/meetingAssistantController');
  const sc = await import('../../controllers/sessionController');
  const { createSeries } = await import('../series/seriesService');
  const { endMeetingOf } = await import('../meetingLive');
  const { chunkVerdict } = await import('../../utils/meetingRules');

  const tag = Date.now().toString(36);
  const [host, producer, guest] = await User.create([
    { name: 'Hana Host', email: `hana-${tag}@example.test`, provider: 'local', emailVerified: true },
    { name: 'Pia Producer', email: `pia-${tag}@example.test`, provider: 'local', emailVerified: true },
    { name: 'Gus Guest', email: `gus-${tag}@guest.invalid`, provider: 'guest' },
  ]);
  const [H, P, G] = [host, producer, guest].map((u) => String(u._id));
  const crew = [{ userId: producer._id, name: 'Pia Producer', role: 'producer' }, { userId: guest._id, name: 'Gus Guest', role: 'guest' }];
  const slot = { date: tomorrow(), startTime: '10:00', endTime: '10:30', timezone: 'UTC' };

  // ---- Booking: the starting state ----
  const mk = async (body: Record<string, unknown>) => call(sc.createSession as Handler, H, { body: { name: 'Sync', ...slot, ...body } });
  const plainRes = await mk({ kind: 'meeting' });
  const plainDoc = plainRes.body.session as { _id: unknown; meetingNotes?: string } | undefined;
  check(plainRes.status === 201 && plainDoc?.meetingNotes === 'off', 'a meeting booked without a choice is just a call', plainRes.body);
  const onDoc = (await mk({ kind: 'meeting', meetingNotes: 'on' })).body.session as { _id: unknown; meetingNotes?: string } | undefined;
  check(onDoc?.meetingNotes === 'on', 'a meeting booked with notes on keeps it');
  const oddDoc = (await mk({ kind: 'meeting', meetingNotes: 'yes please' })).body.session as { meetingNotes?: string } | undefined;
  check(oddDoc?.meetingNotes === 'off', 'an unknown value is a plain call');
  const showDoc = (await mk({ kind: 'show', meetingNotes: 'on' })).body.session as { meetingNotes?: string } | undefined;
  check(showDoc !== undefined && showDoc.meetingNotes === undefined, 'a show never carries a notes choice');

  const plain = await Session.findById(plainDoc?._id);
  const withNotes = await Session.findById(onDoc?._id);
  if (!plain || !withNotes) throw new Error('sessions not made');
  await Session.updateMany({ _id: { $in: [plain._id, withNotes._id] } }, { $set: { crew } });
  const older = await Session.create({ userId: host._id, name: 'Older', kind: 'meeting', ...slot, date: new Date(slot.date), crew });
  const sid = String(plain._id);
  const p = { params: { sessionId: sid } };

  const show = await Project.create({ userId: host._id, name: 'Series show' });
  const { sessions: dates, series } = await createSeries(H, String(show._id), { name: 'Weekly', ...slot, kind: 'meeting', repeat: { freq: 'weekly', count: 3 } });
  check(series.meetingNotes === 'off' && dates.length > 0 && dates.every((d) => d.meetingNotes === 'off'), 'a repeating meeting: every date starts as just a call', dates.map((d) => d.meetingNotes));
  const onSeries = await createSeries(H, String(show._id), { name: 'Weekly notes', ...slot, kind: 'meeting', meetingNotes: 'on', repeat: { freq: 'weekly', count: 2 } });
  check(onSeries.sessions.every((d) => d.meetingNotes === 'on'), 'a repeating meeting with notes: every date has notes');

  try {
    // ---- A plain call ----
    const live = await call(mc.getLiveMeeting as Handler, G, p);
    const lm = live.body.meeting as { notesOn?: boolean } | undefined;
    const lp = live.body.policy as { assistantOn?: boolean } | undefined;
    check(live.status === 200 && lm?.notesOn === false && lp?.assistantOn === false, 'the room is told: no notes, no assistant', live.body);
    await Meeting.updateOne({ sessionId: plain._id, status: 'live' }, { $set: { startedAt: new Date(Date.now() - 60_000) } });
    const now = Date.now();
    const chunk = await call(mc.postChunk as Handler, G, { ...p, body: AUDIO, query: { start: String(now - 8000), dur: '8000', sent: String(now) }, headers: { 'content-type': 'audio/webm' } });
    check(chunk.status === 409 && chunk.body.code === 'notes-off', 'a plain call refuses audio before it is read', chunk);
    const ga = await call(ac.getAssistant as Handler, H, p);
    check((ga.body.settings as { enabled?: boolean } | undefined)?.enabled === false && ga.body.canAsk === false, 'the assistant reads off', ga.body);
    const ask = await call(ac.postAsk as Handler, H, { ...p, body: { question: 'catch me up' } });
    check(ask.status === 409 && ask.body.code === 'notes-off', 'asking the assistant is refused', ask);
    const setA = await call(ac.putAssistant as Handler, H, { ...p, body: { enabled: true } });
    check(setA.status === 409 && setA.body.code === 'notes-off', 'the assistant cannot be switched on before notes', setA);
    const join = await call(sc.joinByToken as Handler, '', { params: { token: String(plain.shareToken) } });
    const js = join.body.session as { meetingNotes?: boolean; meetingTranscribed?: boolean; meetingNotice?: string[] } | undefined;
    check(js?.meetingNotes === false && js.meetingTranscribed === false && js.meetingNotice?.length === 0, 'the join page says nothing about AI', js);

    // ---- Turning notes on ----
    check((await call(mc.postNotes as Handler, G, { ...p, body: { on: true } })).status === 403, 'a guest cannot turn on notes');
    check((await call(mc.postNotes as Handler, H, { ...p, body: { on: false } })).status === 400, 'notes are never turned off here (that is pause)');
    check((await call(mc.postNotes as Handler, H, { ...p, body: {} })).status === 400, 'a body without on: true is refused');
    const on = await call(mc.postNotes as Handler, P, { ...p, body: { on: true } });
    check(on.status === 200 && (on.body.meeting as { notesOn?: boolean } | undefined)?.notesOn === true, 'a producer turns on notes', on);
    const again = await call(mc.postNotes as Handler, H, { ...p, body: { on: true } });
    check(again.status === 200, 'pressing it again is fine');
    const lines = await ChatMessage.find({ sessionId: plain._id, type: 'system' }).lean<Array<{ message: string }>>();
    check(lines.length === 1 && lines[0].message === 'Pia Producer turned on notes', 'everyone is told once, by name', lines);
    const m = await Meeting.findOne({ sessionId: plain._id, status: 'live' });
    check(m?.notesOnBy === P && m.notesOnAt instanceof Date, 'who and when are kept');
    check(m !== null && chunkVerdict(m, G, 1000, 9000) === 'ok', 'audio is taken from now on (verdict only; nothing sent)');
    const ga2 = await call(ac.getAssistant as Handler, H, p);
    check((ga2.body.settings as { enabled?: boolean } | undefined)?.enabled === true, 'the assistant follows the host setting once notes are on', ga2.body);
    const join2 = await call(sc.joinByToken as Handler, '', { params: { token: String(plain.shareToken) } });
    check((join2.body.session as { meetingNotes?: boolean } | undefined)?.meetingNotes === true, 'the join page now says it is transcribed');

    // ---- Older sessions and sessions booked with notes ----
    const lo = await call(mc.getLiveMeeting as Handler, H, { params: { sessionId: String(older._id) } });
    check((lo.body.meeting as { notesOn?: boolean } | undefined)?.notesOn === true, 'a session from before the choice keeps notes on');
    const ln = await call(mc.getLiveMeeting as Handler, H, { params: { sessionId: String(withNotes._id) } });
    check((ln.body.meeting as { notesOn?: boolean } | undefined)?.notesOn === true, 'a session booked with notes starts with them');

    // ---- Policy still wins ----
    const offWs = await Workspace.create({ name: `Off ${tag}`, ownerId: host._id, members: [{ userId: host._id, role: 'owner' }], settings: { meetings: { transcribe: 'off' } } });
    const offShow = await Project.create({ userId: host._id, workspaceId: offWs._id, name: 'Off show' });
    const offRes = await mk({ kind: 'meeting', projectId: String(offShow._id) });
    const offSid = String((offRes.body.session as { _id: unknown })._id);
    await Session.updateOne({ _id: offSid }, { $set: { projectId: offShow._id } });
    const blocked = await call(mc.postNotes as Handler, H, { params: { sessionId: offSid }, body: { on: true } });
    check(blocked.status === 403 && blocked.body.code === 'policy', 'transcription off in the workspace: notes stay off', blocked);
    check((await Meeting.findOne({ sessionId: offSid, status: 'live' }))?.notesOn === false, 'and the meeting is unchanged');

    // ---- After the call ----
    const plain2 = await mk({ kind: 'meeting' });
    const p2 = String((plain2.body.session as { _id: unknown })._id);
    await call(mc.getLiveMeeting as Handler, H, { params: { sessionId: p2 } });
    const endedId = await endMeetingOf(p2);
    const list = await call(mc.listMeetings as Handler, H);
    const ids = (list.body.meetings as Array<{ id: string }>).map((x) => x.id);
    check(Boolean(endedId) && !ids.includes(String(endedId)), 'a plain call that never had notes is not listed', ids);
    await Meeting.updateOne({ sessionId: plain._id, status: 'live' }, { $set: { status: 'ended', endedAt: new Date() } });
    const list2 = await call(mc.listMeetings as Handler, H);
    check((list2.body.meetings as Array<{ id: string }>).some((x) => x.id === String(m?._id)), 'a call whose notes were turned on is listed');
  } finally {
    await Promise.all([User, Session, Meeting, ChatMessage].map((M) => (M as unknown as mongoose.Model<unknown>).deleteMany({})));
  }
}

main()
  .catch((e: Error) => { failed++; process.stdout.write(`FAIL crashed: ${e.stack}\n`); })
  .finally(async () => {
    await closeCheckDb();
    process.stdout.write(`meeting-plain-call-db: ${passed} passed, ${failed} failed\n`);
    process.exit(failed ? 1 : 0);
  });
