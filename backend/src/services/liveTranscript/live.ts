import crypto from 'crypto';
import type { ISession } from '../../models/Session';
import Session from '../../models/Session';
import User from '../../models/User';
import { LiveTranscriptLine } from '../../models/LiveTranscriptLine';
import { LIVE_TRANSCRIPT_MAX_LINES, LIVE_TRANSCRIPT_QUIET_MS } from '../../config/liveInsightLimits';
import { EMPTY_STITCH, flushStitch, lineOf, stitchChunk, type MeetWord, type StitchState } from '../../utils/meetingStitch';
import { speakerName } from '../../utils/meetingRules';
import { liveKey, liveKeyParts, liveVerdict, maySendAudio, takeWindow, type LiveVerdict } from '../../utils/liveTranscriptRules';
import { normalizePauses } from '../../utils/takePauses';
import { closedPauses } from '../takeControl';
import { transcribeChunk } from '../meetingTranscribe';
import { socketRef } from '../socketRef';
import { logger } from '../../utils/logger';

/**
 * The studio's live transcript (tracker ai-live-transcript-tools). Built on
 * the meeting transcript: each browser on stage sends overlapping windows of
 * its own mic (frontend lib/meeting/recorder.ts), the configured speech
 * provider hears them (services/meetingTranscribe.ts, the same small queue),
 * and windows are stitched per speaker (utils/meetingStitch.ts). Differences:
 * it runs only while a take records and the crew turned it on, times are on
 * the take's clock, and lines go to the crew room only (`studio:<id>:control`),
 * so guests see nothing new. Stitch state lives in this process, keyed by
 * take and speaker; a restart loses at most the words still waiting.
 */

const stitches = new Map<string, StitchState>();
const timers = new Map<string, NodeJS.Timeout>();
const busy = new Set<string>();
// Session first: take ids are made by the host's browser, so two sessions may name the same take (security review 2026-12-11).
const key = (sessionId: string, takeId: string, userId: string) => liveKey(sessionId, takeId, userId);
const crewRoom = (sessionId: string) => `studio:${sessionId}:control`;

export interface LiveLineView { id: string; userId: string; name: string; startMs: number; endMs: number; text: string }

export function emitLiveState(sessionId: string, on: boolean): void {
  // Everyone in the room needs to know whether to send their mic; only the crew sees anything.
  socketRef()?.to(`studio:${sessionId}`).emit('live-transcript:state', { sessionId, on });
}

interface Speaker { session: Pick<ISession, '_id' | 'userId' | 'crew'>; takeId: string; userId: string; name: string }

async function saveLine(sp: Speaker, words: MeetWord[]): Promise<void> {
  const line = lineOf(words);
  if (!line) return;
  const view: LiveLineView = { id: crypto.randomBytes(6).toString('hex'), userId: sp.userId, name: sp.name, ...line };
  const sessionId = String(sp.session._id);
  const count = await LiveTranscriptLine.countDocuments({ sessionId: sp.session._id, takeId: sp.takeId });
  if (count < LIVE_TRANSCRIPT_MAX_LINES) {
    await LiveTranscriptLine.create({
      sessionId: sp.session._id, userId: sp.session.userId, takeId: sp.takeId, lineId: view.id,
      speakerId: sp.userId, name: sp.name.slice(0, 80), startMs: view.startMs, endMs: view.endMs, text: view.text.slice(0, 2000),
    });
  }
  socketRef()?.to(crewRoom(sessionId)).emit('live-transcript:lines', { sessionId, takeId: sp.takeId, lines: [view] });
}

function scheduleQuietFlush(sp: Speaker): void {
  const k = key(String(sp.session._id), sp.takeId, sp.userId);
  clearTimeout(timers.get(k));
  if (!stitches.get(k)?.pending.length) return;
  timers.set(k, setTimeout(() => {
    timers.delete(k);
    if (busy.has(k)) return;
    const state = stitches.get(k);
    if (!state) return;
    const { commit } = flushStitch(state);
    // Quiet this long: the next window starts a fresh stitch, so nothing is kept for a speaker who left.
    stitches.delete(k);
    void saveLine(sp, commit).catch((e: unknown) => logger.warn('Live transcript line not saved', { error: (e as Error).message }));
  }, LIVE_TRANSCRIPT_QUIET_MS));
}

export interface LiveChunk { session: ISession; userId: string; audio: Buffer; mime: string; query: { start: number; dur: number; sent: number }; final: boolean }

const pausesOf = (s: ISession, now: number) => normalizePauses(closedPauses(s), s.recordingPausedAt?.getTime() ?? null, now);

/** Transcribes one window of the caller's own mic onto the running take. */
export async function addLiveChunk(c: LiveChunk): Promise<LiveVerdict | 'bad-timing' | 'not-on-stage'> {
  const verdict = liveVerdict(c.session);
  if (verdict !== 'ok') return verdict;
  if (!maySendAudio(c.session, c.userId)) return 'not-on-stage';
  const takeId = String(c.session.activeRecordingId);
  const start = (c.session.recordingStartTime as Date).getTime();
  const now = Date.now();
  const win = takeWindow(c.query, now, start, pausesOf(c.session, now));
  if (!win) return 'bad-timing';
  const k = key(String(c.session._id), takeId, c.userId);
  busy.add(k);
  try {
    const heard = await transcribeChunk(c.audio, c.mime);
    // The take stopped, paused or the transcript was turned off while the provider listened: drop it.
    const fresh = await Session.findById(c.session._id).select('kind liveTranscript recordingActive recordingStartTime activeRecordingId recordingPausedAt userId crew stage stageAsk removed');
    if (!fresh) return 'not-recording';
    const after = liveVerdict(fresh);
    if (after !== 'ok') return after;
    if (String(fresh.activeRecordingId) !== takeId) return 'not-recording';
    // Taken off stage or removed while the provider listened: nothing of theirs is kept.
    if (!maySendAudio(fresh, c.userId)) return 'not-on-stage';
    const host = await User.findById(fresh.userId).select('name').lean<{ name?: string }>();
    const sp: Speaker = { session: fresh, takeId, userId: c.userId, name: speakerName(fresh, host?.name ?? '', c.userId) };
    const { commit, state } = stitchChunk(stitches.get(k) ?? EMPTY_STITCH, { startMs: win.startMs, durationMs: win.durationMs, words: heard.words }, c.final);
    stitches.set(k, state);
    await saveLine(sp, commit);
    scheduleQuietFlush(sp);
    return 'ok';
  } finally {
    busy.delete(k);
  }
}

/** A take ended: commit what every speaker of it had waiting, then forget its state. Safe to call for any take. */
export async function endLiveTake(sessionId: string, takeId: string): Promise<void> {
  try {
    const session = await Session.findById(sessionId).select('userId crew');
    for (const [k, state] of stitches) {
      const parts = liveKeyParts(k);
      if (!parts || parts.sessionId !== sessionId || parts.takeId !== takeId) continue;
      const { userId } = parts;
      clearTimeout(timers.get(k));
      timers.delete(k);
      stitches.delete(k);
      const { commit } = flushStitch(state);
      if (!session || !commit.length) continue;
      const host = await User.findById(session.userId).select('name').lean<{ name?: string }>();
      await saveLine({ session, takeId, userId, name: speakerName(session, host?.name ?? '', userId) }, commit);
    }
  } catch (error) {
    logger.warn('Live transcript: take end not settled', { sessionId, error: (error as Error).message });
  }
}

/** The crew's view of a take: its lines in time order (newest `limit`). */
export async function readLines(sessionId: string, takeId: string, limit: number): Promise<LiveLineView[]> {
  const rows = await LiveTranscriptLine.find({ sessionId, takeId }).sort({ startMs: -1 }).limit(limit)
    .select('lineId speakerId name startMs endMs text').lean<Array<{ lineId: string; speakerId: string; name: string; startMs: number; endMs: number; text: string }>>();
  return rows.reverse().map((r) => ({ id: r.lineId, userId: r.speakerId, name: r.name, startMs: r.startMs, endMs: r.endMs, text: r.text }));
}
