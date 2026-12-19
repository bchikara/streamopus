import crypto from 'crypto';
import type { Model, Types } from 'mongoose';
import Meeting, { MAX_MEETING_LINES, type IMeeting, type IMeetingLine } from '../models/Meeting';
import type { ISession } from '../models/Session';
import User from '../models/User';
import { logger } from '../utils/logger';
import { EMPTY_STITCH, flushStitch, lineOf, stitchChunk, type MeetWord, type StitchState } from '../utils/meetingStitch';
import { chunkVerdict, notesOnAtStart, setOptOut, setPaused, speakerName, type ChunkVerdict } from '../utils/meetingRules';
import { notesChatLine } from '../utils/recordingAnnounce';
import { nameOf, postSystemLine } from './recordingAnnounce';
import { getIOSafe } from './socketService';
import { transcribeChunk } from './meetingTranscribe';
import { rememberLater } from './meetingMemory';
import { autopilotLater } from './connectors/autopilot';
import { workspaceIdOfSession } from './meetingPolicy';
import MeetingMemory from '../models/MeetingMemory';
import { readBreakouts } from './breakouts';
import { peopleIn, roomOfPerson } from '../utils/breakouts';
import { saveMeetingCrew } from './meetingReaders';
import { publicLine, pushTargets } from '../utils/meetingRoomLines';

/**
 * A meeting's live transcript (sessions of kind 'meeting'). Each browser sends
 * short windows of its own mic (POST /api/meetings/session/:id/chunks); they
 * are transcribed by the local Whisper service, stitched per speaker
 * (utils/meetingStitch.ts), saved as lines and sent to everyone in the room
 * (`meeting:lines`). Pause and opt-out are on the Meeting and reach everyone
 * as `meeting:state`. Ending the session ends the meeting (`meeting:ended`).
 * Stitch state lives in this process: a restart commits nothing waiting, at
 * worst losing the last second or two of a sentence.
 */

const stitches = new Map<string, StitchState>();
const timers = new Map<string, NodeJS.Timeout>();
const busy = new Set<string>();
const names = new Map<string, string>();
/** A speaker who goes quiet: their last words are committed after this long without a new window. */
const QUIET_FLUSH_MS = 9000;

const room = (sessionId: string) => `studio:${sessionId}`;
const key = (meetingId: string, userId: string) => `${meetingId}:${userId}`;

export function meetingState(m: IMeeting) {
  return { id: String(m._id), status: m.status, startedAt: m.startedAt.getTime(), paused: m.paused, notesOn: m.notesOn !== false, optedOut: m.optedOut, unremembered: m.unremembered ?? [] };
}

function emitState(m: IMeeting): void {
  getIOSafe()?.to(room(String(m.sessionId))).emit('meeting:state', { sessionId: String(m.sessionId), ...meetingState(m) });
}

/** Lookups in flight per session, so calls that arrive together (state + first chunk on join) share one meeting. */
const starting = new Map<string, Promise<IMeeting>>();

/** The live meeting of a session, started on first use. */
export function liveMeetingOf(session: ISession): Promise<IMeeting> {
  const k = String(session._id);
  const inflight = starting.get(k);
  if (inflight) return inflight;
  const next = findOrStartMeeting(session).finally(() => starting.delete(k));
  starting.set(k, next);
  return next;
}

async function findOrStartMeeting(session: ISession): Promise<IMeeting> {
  const found = await Meeting.findOne({ sessionId: session._id, status: 'live' });
  if (found) return found;
  // The workspace whose meeting policy governs it, fixed now (services/meetingPolicy.ts).
  const wsId = await workspaceIdOfSession(session._id);
  // A plain call (mtg-plain-call) starts with notes off: nothing is transcribed until the host turns them on.
  return createLiveMeeting(Meeting, {
    sessionId: session._id as Types.ObjectId, userId: session.userId, name: session.name, notesOn: notesOnAtStart(session), ...(wsId ? { workspaceId: wsId } : {}),
  });
}

export interface LiveMeetingFields { sessionId: Types.ObjectId; userId: Types.ObjectId; name: string; notesOn?: boolean; workspaceId?: Types.ObjectId | string }

const isDuplicateKey = (e: unknown): boolean => typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 11000;

/**
 * Starts the session's live meeting, or returns the one another instance just
 * started: the unique partial index (models/Meeting.ts ONE_LIVE_INDEX) refuses a
 * second live meeting, and that refusal means "use theirs".
 */
export async function createLiveMeeting(M: Model<IMeeting>, f: LiveMeetingFields): Promise<IMeeting> {
  try {
    return await M.create({ ...f, startedAt: new Date() });
  } catch (e) {
    if (!isDuplicateKey(e)) throw e;
    const theirs = await M.findOne({ sessionId: f.sessionId, status: 'live' });
    // Ended between their insert and this read: start ours now that the slot is free.
    return theirs ?? M.create({ ...f, startedAt: new Date() });
  }
}

/**
 * In a breakout room a line says which one, live and in the notes after the call, and who was in the
 * room then: only they (and the crew) ever read it (utils/meetingRoomLines.ts). Null in the main room.
 */
export async function lineRoom(sessionId: string, userId: string): Promise<{ id: string; name: string; audience: string[] } | null> {
  const state = await readBreakouts(sessionId).catch(() => null);
  const r = roomOfPerson(state, userId);
  return r && state ? { id: r.id, name: r.name, audience: [...new Set([...peopleIn(state, r.id), userId])] } : null;
}

export async function saveLines(meeting: IMeeting, userId: string, name: string, words: MeetWord[]): Promise<void> {
  const line = lineOf(words);
  if (!line) return;
  const where = await lineRoom(String(meeting.sessionId), userId);
  const full: IMeetingLine = { id: crypto.randomBytes(6).toString('hex'), userId, name, ...line, ...(where ? { roomId: where.id, room: where.name, audience: where.audience } : {}) };
  const known = meeting.people.some((p) => p.userId === userId);
  await Meeting.updateOne(
    { _id: meeting._id, [`lines.${MAX_MEETING_LINES}`]: { $exists: false } },
    { $push: { lines: full }, ...(known ? {} : { $addToSet: { people: { userId, name } } }) },
  );
  if (!known) meeting.people.push({ userId, name });
  // A breakout line reaches the people in that room and the crew, never the other rooms.
  getIOSafe()?.to(pushTargets(String(meeting.sessionId), full)).emit('meeting:lines', { sessionId: String(meeting.sessionId), lines: [publicLine(full)] });
}

function scheduleQuietFlush(meeting: IMeeting, userId: string, name: string): void {
  const k = key(String(meeting._id), userId);
  clearTimeout(timers.get(k));
  if (!stitches.get(k)?.pending.length) return;
  timers.set(k, setTimeout(() => {
    timers.delete(k);
    if (busy.has(k)) return;
    const state = stitches.get(k);
    if (!state) return;
    const { commit, state: next } = flushStitch(state);
    stitches.set(k, next);
    void saveLines(meeting, userId, name, commit).catch((e: unknown) => logger.warn('Meeting line not saved', { error: (e as Error).message }));
  }, QUIET_FLUSH_MS));
}

export interface ChunkIn { session: ISession; userId: string; audio: Buffer; mime: string; startMs: number; durationMs: number; final: boolean }

/** Transcribes and adds one chunk. The speaker is the caller (`userId`), always. */
export async function addChunk(meeting: IMeeting, c: ChunkIn): Promise<ChunkVerdict> {
  const verdict = chunkVerdict(meeting, c.userId, c.startMs, c.startMs + c.durationMs);
  if (verdict !== 'ok') return verdict;
  const k = key(String(meeting._id), c.userId);
  busy.add(k);
  try {
    const heard = await transcribeChunk(c.audio, c.mime, meeting.language);
    // Paused, opted out or ended while Whisper listened: drop it.
    const now = await Meeting.findById(meeting._id).select('status paused pauses optedOut language notesOn');
    if (!now) return 'ended';
    const after = chunkVerdict(now, c.userId, c.startMs, c.startMs + c.durationMs);
    if (after !== 'ok') return after;
    if (!now.language && heard.language && heard.words.length) await Meeting.updateOne({ _id: meeting._id }, { $set: { language: heard.language } });
    const host = await User.findById(c.session.userId).select('name').lean<{ name?: string }>();
    const name = speakerName(c.session, host?.name ?? '', c.userId);
    const { commit, state } = stitchChunk(stitches.get(k) ?? EMPTY_STITCH, { startMs: c.startMs, durationMs: c.durationMs, words: heard.words }, c.final);
    stitches.set(k, state);
    names.set(k, name);
    await saveLines(meeting, c.userId, name, commit);
    scheduleQuietFlush(meeting, c.userId, name);
    return 'ok';
  } finally {
    busy.delete(k);
  }
}

export async function pauseMeeting(meeting: IMeeting, paused: boolean): Promise<IMeeting> {
  const next = setPaused({ status: meeting.status, paused: meeting.paused, pauses: meeting.pauses.map((p) => ({ fromMs: p.fromMs, toMs: p.toMs ?? undefined })), optedOut: meeting.optedOut }, paused, Date.now() - meeting.startedAt.getTime());
  meeting.paused = next.paused;
  meeting.pauses = next.pauses;
  await meeting.save();
  emitState(meeting);
  return meeting;
}

/**
 * Turns notes on in a plain call (mtg-plain-call). One conditional write, so two hosts pressing at once
 * announce it once; everyone in the room gets the new state (their join card opens) and a chat line.
 * Returns null when notes were already on.
 */
export async function turnOnNotes(meeting: IMeeting, byUserId: string): Promise<IMeeting | null> {
  const next = await Meeting.findOneAndUpdate(
    { _id: meeting._id, status: 'live', notesOn: false },
    { $set: { notesOn: true, notesOnAt: new Date(), notesOnBy: byUserId } },
    { new: true },
  );
  if (!next) return null;
  emitState(next);
  const sessionId = String(next.sessionId);
  // The assistant follows the host's setting from now on: every browser reads it again.
  getIOSafe()?.to(room(sessionId)).emit('meeting:assistant', { sessionId, ...(next.assistant ?? {}) });
  try {
    await postSystemLine(sessionId, notesChatLine(await nameOf(sessionId, byUserId)));
  } catch (error) {
    logger.warn('Notes announcement not sent', { sessionId, error: (error as Error).message });
  }
  return next;
}

export async function optOutOfMeeting(meeting: IMeeting, userId: string, optOut: boolean): Promise<IMeeting> {
  meeting.optedOut = setOptOut(meeting.optedOut, userId, optOut);
  await meeting.save();
  if (optOut) forgetSpeaker(String(meeting._id), userId);
  emitState(meeting);
  return meeting;
}

/**
 * "Don't remember what I say": the person's lines and facts about them stay
 * out of everyone's meeting memory (services/meetingMemory.ts). Anything
 * already kept about them from this meeting goes at once.
 */
export async function setUnremembered(meeting: IMeeting, userId: string, off: boolean): Promise<IMeeting> {
  meeting.unremembered = setOptOut(meeting.unremembered ?? [], userId, off);
  await meeting.save();
  if (off) await MeetingMemory.deleteMany({ meetingId: meeting._id, kind: 'person', 'about.userId': userId });
  emitState(meeting);
  return meeting;
}

/** Someone opted out: whatever of theirs was waiting is dropped, not committed. */
function forgetSpeaker(meetingId: string, userId: string): void {
  const k = key(meetingId, userId);
  clearTimeout(timers.get(k));
  timers.delete(k);
  stitches.delete(k);
  names.delete(k);
}

/** Commits what every speaker had waiting, then closes the meeting. Safe to call when there is none. */
export async function endMeetingOf(sessionId: string): Promise<string | null> {
  try {
    const meeting = await Meeting.findOne({ sessionId, status: 'live' });
    if (!meeting) return null;
    const id = String(meeting._id);
    for (const [k, state] of stitches) {
      if (!k.startsWith(`${id}:`)) continue;
      const userId = k.slice(id.length + 1);
      const { commit } = flushStitch(state);
      const name = names.get(k) ?? meeting.people.find((p) => p.userId === userId)?.name ?? 'Guest';
      if (!meeting.optedOut.includes(userId)) await saveLines(meeting, userId, name, commit);
      forgetSpeaker(id, userId);
    }
    // Who the co-hosts were, kept with the meeting: they read every breakout room afterwards, someone promoted later does not.
    await saveMeetingCrew({ _id: meeting._id }, sessionId).catch((e: unknown) => logger.warn('Meeting crew not saved', { error: (e as Error).message }));
    await Meeting.updateOne({ _id: meeting._id }, { $set: { status: 'ended', endedAt: new Date(), paused: false } });
    getIOSafe()?.to(room(sessionId)).emit('meeting:ended', { sessionId, meetingId: id });
    // A plain call whose notes were never turned on has nothing to remember or act on.
    if (meeting.notesOn !== false) {
      // Both follow the meeting's payer's plan, asked at their start (services/billing/meetingSeats.ts meetingAutomationOf).
      rememberLater(id, { ai: true, auto: true });
      autopilotLater(id);
    }
    return id;
  } catch (error) {
    logger.error('Could not end the meeting', { sessionId, error: (error as Error).message });
    return null;
  }
}
