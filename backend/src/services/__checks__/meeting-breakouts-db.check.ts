/**
 * Breakout rooms inside a meeting (live-large-meetings phase 2) against a real
 * Mongo and a throwaway Redis (the breakout state's store):
 *
 * - token scoping: a guest gets a token for their own room only; a knocker in
 *   the waiting room (no seat) and a stranger get none; a co-host may visit any
 * - the meeting recording refuses to start while rooms are open, and rooms
 *   refuse to open while the meeting records (services/breakouts.ts
 *   recordingBlocksRooms; the socket handler's open step reads it)
 * - a transcript line is attributed to the speaker's room (guest or visiting
 *   co-host), never in the main room or while the rooms are a draft
 * - notes stored from such lines say the room of each item and name the rooms
 *   in the summary (services/meetingNotesStore.ts)
 *
 *   run:   npx tsx src/services/__checks__/meeting-breakouts-db.check.ts
 *   needs: CHECK_MONGO_URI's server (own database, utils/__checks__/checkDb) and
 *          redis-server on PATH (its own throwaway instance).
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import mongoose from 'mongoose';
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

process.env.MONGODB_URI = checkDbUri('meeting-breakouts');
process.env.JWT_SECRET ??= 'check-only-secret';
process.env.JWT_REFRESH_SECRET ??= 'check-only-refresh-secret';

type Br = typeof import('../breakouts');
type Rules = typeof import('../../utils/breakouts');

async function openRoomsFor(br: Br, rules: Rules, sid: string, guest: string): Promise<void> {
  await br.changeBreakouts(sid, (cur) => (cur ? { ok: true, state: cur } : rules.createDraft(sid, ['Design', 'Ops'], { minutes: 10 })));
  await br.changeBreakouts(sid, (cur) => (cur ? rules.movePerson(cur, guest, 'r1') : { ok: false, message: 'none' }));
}

/**
 * The crew is who the co-hosts were during the meeting (owner decision 2026-12-18): saved when rooms
 * open and when the meeting ends. A co-host demoted afterwards keeps every room; a guest promoted
 * afterwards does not get them. A meeting from before the list existed uses the session's co-hosts now.
 */
async function crewAtTheTime(user: (name: string) => Promise<string>): Promise<void> {
  const { default: Session } = await import('../../models/Session');
  const { default: Meeting } = await import('../../models/Meeting');
  const { isMeetingCrew, saveMeetingCrew } = await import('../meetingReaders');
  const { endMeetingOf } = await import('../meetingLive');
  const { linesFor } = await import('../../utils/meetingRoomLines');
  const [host, pat, gus, other] = await Promise.all(['Crew Host', 'Pat Cohost', 'Gus Guest', 'Ola Other'].map(user));
  const s = await Session.create({
    userId: host, name: 'Crew meeting', kind: 'meeting', date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'active',
    projectId: new mongoose.Types.ObjectId(), crew: [{ userId: pat, name: 'Pat', role: 'producer' }, { userId: gus, name: 'Gus', role: 'guest' }, { userId: other, name: 'Ola', role: 'guest' }],
  });
  const sid = String(s._id);
  const roomLine = { id: 'r1line', userId: other, name: 'Ola', startMs: 1, endMs: 2, text: 'only room one heard this', roomId: 'r1', room: 'One', audience: [other] };
  const mainLine = { id: 'mline', userId: host, name: 'Crew Host', startMs: 0, endMs: 1, text: 'welcome' };
  const m0 = await Meeting.create({ sessionId: sid, userId: host, name: 'Crew meeting', startedAt: new Date(), status: 'live', lines: [mainLine, roomLine] });
  check(m0.crew === undefined && await isMeetingCrew(m0, pat) && !(await isMeetingCrew(m0, gus)), 'no saved list yet: the session\'s co-hosts now');

  await saveMeetingCrew({ sessionId: sid, status: 'live' }, sid);
  check((await Meeting.findById(m0._id).lean())?.crew?.join() === pat, 'rooms opening saves the co-hosts');
  await endMeetingOf(sid);
  const ended = await Meeting.findById(m0._id).lean();
  check(ended?.status === 'ended' && ended.crew?.join() === pat, 'the meeting ending keeps the list');

  // After the meeting: Pat is demoted, Gus promoted.
  await Session.updateOne({ _id: sid }, { $set: { crew: [{ userId: pat, name: 'Pat', role: 'guest' }, { userId: gus, name: 'Gus', role: 'producer' }, { userId: other, name: 'Ola', role: 'guest' }] } });
  const m = await Meeting.findById(m0._id);
  if (!m) throw new Error('meeting gone');
  check(await isMeetingCrew(m, pat), 'a co-host demoted after the meeting is still its crew');
  check(linesFor(m.lines, pat, await isMeetingCrew(m, pat)).some((l) => l.id === 'r1line'), '...and still reads every room');
  check(!(await isMeetingCrew(m, gus)), 'a guest promoted after the meeting is not its crew');
  check(!linesFor(m.lines, gus, await isMeetingCrew(m, gus)).some((l) => l.id === 'r1line'), '...and does not get the rooms');
  check(await isMeetingCrew(m, host), 'the host always counts');
}

async function main(): Promise<void> {
  const redis = await throwawayRedis();
  await openCheckDb('meeting-breakouts');
  try {
    const { default: Session } = await import('../../models/Session');
    const { default: User } = await import('../../models/User');
    const { default: Meeting } = await import('../../models/Meeting');
    const br = await import('../breakouts');
    const rules = await import('../../utils/breakouts');
    const { startMeetingRecording } = await import('../meetingRecording');
    const { lineRoom } = await import('../meetingLive');
    const { storeNotes } = await import('../meetingNotesStore');
    const { writeNotes } = await import('../../utils/meetingNotes');
    await Session.init();

    const user = async (name: string) => String((await User.create({ name, email: `${name.replace(/\W/g, '').toLowerCase()}-${Date.now()}@example.test`, provider: 'local', emailVerified: true, password: 'Check-only-1' }))._id);
    const host = await user('Host');
    const ana = await user('Ana');
    const ben = await user('Ben');
    const cohost = await user('Co Host');
    const knocker = await user('Knocker');
    const stranger = await user('Stranger');
    const s = await Session.create({
      userId: host, name: 'Big meeting', kind: 'meeting', date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'active',
      projectId: new mongoose.Types.ObjectId(),
      crew: [{ userId: ana, name: 'Ana', role: 'guest' }, { userId: ben, name: 'Ben', role: 'guest' }, { userId: cohost, name: 'Co Host', role: 'producer' }],
      meetingRoom: { locked: false, waitingRoom: true }, waiting: [{ userId: knocker, name: 'Knocker', at: new Date(), role: 'guest' }],
    });
    const sid = String(s._id);

    await openRoomsFor(br, rules, sid, ana);
    check(await br.tokenRoom(rules.breakoutRoomName(sid, 'r1'), ana) === null, 'a draft gives no breakout token');
    check(await lineRoom(sid, ana) === null, 'a draft attributes no line to a room');
    const opened = await br.changeBreakouts(sid, (cur, now) => (cur ? rules.openRooms(cur, now, false) : { ok: false, message: 'none' }));
    check(opened.ok && opened.state?.phase === 'open', 'rooms open');
    await br.changeBreakouts(sid, (cur) => (cur ? rules.visitRoom(cur, cohost, 'r2') : { ok: false, message: 'none' }));

    check((await br.tokenRoom(rules.breakoutRoomName(sid, 'r1'), ana))?.room === rules.breakoutRoomName(sid, 'r1'), 'a guest gets a token for their own room');
    check(await br.tokenRoom(rules.breakoutRoomName(sid, 'r2'), ana) === null, 'a guest gets none for another room');
    check(await br.tokenRoom(rules.breakoutRoomName(sid, 'r1'), knocker) === null, 'a knocker in the waiting room gets no breakout token');
    check(await br.tokenRoom(rules.breakoutRoomName(sid, 'r1'), stranger) === null, 'a stranger gets no breakout token');
    check((await br.tokenRoom(rules.breakoutRoomName(sid, 'r1'), cohost))?.role === 'producer', 'a co-host may visit any room');

    const rec = await startMeetingRecording(sid);
    check(!rec.ok && rec.status === 409, 'recording refused while rooms are open', rec);
    check((await Session.findById(sid).lean())?.programRecording?.egressId === undefined, '...and nothing started');

    check((await lineRoom(sid, ana))?.name === 'Design', 'a guest\'s line is attributed to their room');
    check((await lineRoom(sid, cohost))?.name === 'Ops', 'a visiting co-host\'s line is attributed to the room they visit');
    check(await lineRoom(sid, ben) === null, 'a line in the main room has no room');

    // Notes from lines said in rooms.
    const lines = [
      { id: 'l1', userId: host, name: 'Host', startMs: 0, endMs: 1000, text: 'Welcome everyone, splitting into rooms.' },
      { id: 'l2', userId: ana, name: 'Ana', startMs: 60_000, endMs: 61_000, text: 'I will send the design review notes by Friday.', roomId: 'r1', room: 'Design' },
    ];
    const meeting = await Meeting.create({ sessionId: sid, userId: host, name: 'Big meeting', startedAt: new Date(), status: 'ended', lines, people: [{ userId: ana, name: 'Ana' }] });
    const notes = await storeNotes(meeting, writeNotes(lines, meeting.people, meeting.startedAt), 'auto');
    const stored = (await Meeting.findById(meeting._id).lean())?.notes;
    check(notes.actions.some((a) => a.room === 'Design'), 'an action item from a room says which room', notes.actions);
    check(Boolean(stored?.actions.some((a) => a.room === 'Design')), 'the room is stored with the item');
    check(Boolean(stored?.summary.includes('Breakout rooms: Design (Ana).')), 'the summary names the rooms', stored?.summary);
    check((await Meeting.findById(meeting._id).lean())?.lines[1].room === 'Design', 'a line keeps its room in Mongo');

    // Bring everyone back: then a meeting that records keeps the rooms shut.
    await br.changeBreakouts(sid, () => ({ ok: true, state: null }));
    check(!(await br.breakoutsOpen(sid)), 'rooms closed');
    check(!(await br.recordingBlocksRooms(sid)), 'nothing records yet: rooms may open');
    await Session.updateOne({ _id: sid }, { $set: { programRecording: { egressId: 'EG_check', recordingId: 'meeting-check', key: 'k', startedAt: new Date() } } });
    check(await br.recordingBlocksRooms(sid), 'a recording meeting keeps rooms shut');
    const blocked = await br.recordingBlocksRooms(sid);
    const draft = rules.createDraft(sid, ['A'], {});
    const assigned = draft.ok ? rules.autoAssign(draft.state, [ana]) : draft;
    check(assigned.ok && !rules.openRooms(assigned.state, Date.now(), blocked).ok, 'the open step is refused while it records');
    await crewAtTheTime(user);
    const show = await Session.create({ userId: host, name: 'A show', kind: 'show', date: new Date(), startTime: '10:00', endTime: '11:00', timezone: 'UTC', status: 'active', projectId: new mongoose.Types.ObjectId(), programRecording: { egressId: 'EG_show', recordingId: 'r', key: 'k', startedAt: new Date() } });
    check(!(await br.recordingBlocksRooms(String(show._id))), 'a show keeps its own rule (only a take blocks its rooms)');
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
