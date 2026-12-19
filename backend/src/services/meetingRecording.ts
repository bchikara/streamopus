import mongoose from 'mongoose';
import type { Server } from 'socket.io';
import Session from '../models/Session';
import { Recording } from '../models/Project';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { comingSoon } from '../utils/comingSoon';
import { NOT_TRASHED } from '../utils/trashRules';
import { markAssembling, programKey, startEgress, stopProgramRecording } from './programRecording';
import { pushMeetingRoom } from './meetingLobby';
import { announceRecording } from './recordingAnnounce';
import { canInProject } from './workspaceAccess';
import { breakoutsOpen } from './breakouts';

/**
 * Recording a large meeting (live-large-meetings phase 1): ONE composite file,
 * never a track per camera. Zoom's "active speaker with shared screen" cloud
 * recording: the shared screen fills the frame with the person talking in a
 * corner, or the person talking fills it when nobody shares. Drawn on the
 * server by LiveKit Egress with Cue's /egress page in its 'meeting' layout
 * (frontend components/stage/MeetingComposite.tsx), which receives only the
 * screen, the current speaker's camera and the latest speakers' audio, so its
 * cost does not grow with the room. Without Cue's page configured
 * (EGRESS_TEMPLATE_URL empty, local dev) LiveKit's own single-speaker
 * template draws it.
 *
 * It reuses the program recording's slot on the session (`programRecording`)
 * and its queue, which attaches the file to the Recording made here at the
 * start, bound to the meeting's session in the meeting's show, when LiveKit
 * has written it. A session take's Recording must exist before any part joins
 * it (services/takeParts.ts ensureRecording fails closed otherwise); a show's
 * take gets it from stampTakeStart, a meeting's recording from
 * `createMeetingTake`. Every way the meeting ends stops it (`endMeetingRecording`:
 * End, the host not coming back, everyone gone). Off by default: the host or
 * a co-host presses Record, and the room says "Recording" to everyone for as
 * long as it runs.
 */

export const MEETING_LAYOUT = 'meeting';

/** `started`: this call started it (false: it was already running), so the room is told once. */
export type MeetingRecordResult = { ok: true; started: boolean } | { ok: false; status: number; message: string };

type Id = mongoose.Types.ObjectId;

/** The Recording the composite file lands in, bound to the meeting's session from its start. */
async function createMeetingTake(t: { sessionId: string; projectId: Id; recordingId: string; name: string; startedAt: Date }): Promise<void> {
  await Recording.create({
    projectId: t.projectId, sessionId: t.sessionId, tempRecordingId: t.recordingId, name: t.name,
    duration: 0, status: 'processing', trackIds: [], tracks: [], participants: [], recordingStartedAt: t.startedAt,
  });
}

/** A start that could not be registered: the claim is given back, the egress stopped, the empty take removed. */
async function undoStart(sessionId: string, egressId: string, recordingId: string): Promise<void> {
  await Session.updateOne({ _id: sessionId, 'programRecording.egressId': egressId }, { $unset: { programRecording: 1 } }).catch(() => undefined);
  await stopLoser(egressId);
  await Recording.deleteOne({ sessionId, tempRecordingId: recordingId, trackIds: { $size: 0 } }).catch(() => undefined);
}

export async function startMeetingRecording(sessionId: string): Promise<MeetingRecordResult> {
  const s = await Session.findById(sessionId).select('kind status programRecording projectId userId name');
  if (!s || s.kind !== 'meeting') return { ok: false, status: 404, message: 'Meeting not found' };
  if (s.status === 'ended') return { ok: false, status: 409, message: 'This meeting has ended' };
  if (s.programRecording?.egressId) return { ok: true, started: false };
  // The recording draws the main room only; while people are in breakout rooms nothing is recorded (same rule as a take).
  if (await breakoutsOpen(sessionId)) return { ok: false, status: 409, message: 'Bring everyone back from the breakout rooms before recording.' };
  if (!s.projectId) return { ok: false, status: 409, message: 'This meeting has no show to save the recording in' };
  if (!env.R2_ENDPOINT || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY) return { ok: false, status: 503, message: comingSoon('Recording meetings') };
  const recordingId = `meeting-${sessionId}-${Date.now()}`;
  const key = programKey(sessionId, recordingId);
  let egressId: string;
  try {
    egressId = await startEgress(sessionId, key, { layout: MEETING_LAYOUT, meeting: true });
  } catch (error) {
    logger.error('Meeting recording failed to start', { sessionId, error: (error as Error).message });
    return { ok: false, status: 502, message: 'The video server could not start recording this meeting' };
  }
  const startedAt = new Date();
  // Claimed only if nobody started one meanwhile; a loser stops its own egress.
  const claimed = await Session.updateOne(
    { _id: sessionId, 'programRecording.egressId': { $exists: false } },
    { $set: { programRecording: { egressId, recordingId, key, startedAt } } },
  );
  if (claimed.modifiedCount === 0) {
    await stopLoser(egressId);
    return { ok: true, started: false };
  }
  const name = s.name ? `${s.name} (recording)` : 'Meeting recording';
  try {
    await createMeetingTake({ sessionId, projectId: s.projectId as Id, recordingId, name, startedAt });
    await markAssembling({ sessionId, recordingId, startedAt, projectId: String(s.projectId), userId: String(s.userId), name });
  } catch (error) {
    logger.error('Meeting recording could not be registered', { sessionId, egressId, error: (error as Error).message });
    await undoStart(sessionId, egressId, recordingId);
    return { ok: false, status: 500, message: 'The recording could not be started. Try again.' };
  }
  logger.info('Meeting recording started', { sessionId, egressId });
  await pushMeetingRoom(sessionId);
  return { ok: true, started: true };
}

async function stopLoser(egressId: string): Promise<void> {
  try {
    const { egressClient } = await import('./livekitServer');
    await (await egressClient()).stopEgress(egressId);
  } catch (error) {
    logger.warn('Duplicate meeting recording not stopped', { egressId, error: (error as Error).message });
  }
}

/** Stops the meeting's recording, if one runs, and hands the file to the queue. True when this call stopped it. Never throws. */
export async function stopMeetingRecording(sessionId: string): Promise<boolean> {
  const stopped = await stopProgramRecording(sessionId);
  await pushMeetingRoom(sessionId);
  return stopped;
}

/**
 * The meeting is ending (End, the host not coming back, the room empty): a
 * running recording stops, its file goes to the queue, and the chat says
 * "Recording stopped". A no-op for anything else. Never throws.
 */
export async function endMeetingRecording(sessionId: string, io?: Server | null): Promise<void> {
  try {
    const s = await Session.findById(sessionId).select('kind programRecording').lean<{ kind?: string; programRecording?: { egressId?: string } } | null>();
    if (s?.kind !== 'meeting' || !s.programRecording?.egressId) return;
    if (!(await stopProgramRecording(sessionId))) return;
    await announceRecording(sessionId, { on: false }, io ?? undefined);
    await pushMeetingRoom(sessionId, io ?? undefined);
  } catch (error) {
    logger.warn('Meeting recording not ended', { sessionId, error: (error as Error).message });
  }
}

/**
 * What the Library's meeting page says about the meeting's video: 'none' (the
 * transcript is all there is), 'recording' (running now), 'saving' (stopped,
 * the file not attached yet), 'ready', or 'failed'. `libraryKey` (the
 * session's Library page) only for someone who may open the show it is in;
 * the people who were in the meeting read the transcript but not the host's
 * show, so they are told it was recorded and nothing more.
 */
export type MeetingVideoState = 'none' | 'recording' | 'saving' | 'ready' | 'failed';
export interface MeetingVideo { state: MeetingVideoState; libraryKey: string | null }

export async function meetingVideoOf(sessionId: unknown, userId: string | undefined): Promise<MeetingVideo> {
  const none: MeetingVideo = { state: 'none', libraryKey: null };
  if (!mongoose.Types.ObjectId.isValid(String(sessionId))) return none;
  const [recs, session] = await Promise.all([
    Recording.find({ sessionId, ...NOT_TRASHED }).select('projectId status').lean<Array<{ projectId: Id; status?: string }>>(),
    Session.findById(sessionId).select('programRecording').lean<{ programRecording?: { egressId?: string } } | null>(),
  ]);
  if (!recs.length) return none;
  const running = Boolean(session?.programRecording?.egressId);
  const state: MeetingVideoState = recs.some((r) => r.status === 'ready') ? 'ready'
    : recs.some((r) => r.status === 'processing') ? (running ? 'recording' : 'saving') : 'failed';
  let libraryKey: string | null = null;
  if (userId) {
    for (const r of recs) {
      if (await canInProject(userId, r.projectId, 'view')) { libraryKey = String(sessionId); break; }
    }
  }
  return { state, libraryKey };
}
