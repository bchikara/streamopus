import Session from '../models/Session';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { comingSoon } from '../utils/comingSoon';
import { markAssembling, programKey, startEgress, stopProgramRecording } from './programRecording';
import { pushMeetingRoom } from './meetingLobby';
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
 * and its queue, which attaches the file to a Recording in the meeting's show
 * when LiveKit has written it. Every way the meeting ends stops it
 * (socket end-session). Off by default: the host presses Record, and the room
 * says "Recording" to everyone for as long as it runs.
 */

export const MEETING_LAYOUT = 'meeting';

export type MeetingRecordResult = { ok: true } | { ok: false; status: number; message: string };

export async function startMeetingRecording(sessionId: string): Promise<MeetingRecordResult> {
  const s = await Session.findById(sessionId).select('kind status programRecording projectId userId name');
  if (!s || s.kind !== 'meeting') return { ok: false, status: 404, message: 'Meeting not found' };
  if (s.status === 'ended') return { ok: false, status: 409, message: 'This meeting has ended' };
  if (s.programRecording?.egressId) return { ok: true };
  // The recording draws the main room only; while people are in breakout rooms nothing is recorded (same rule as a take).
  if (await breakoutsOpen(sessionId)) return { ok: false, status: 409, message: 'Bring everyone back from the breakout rooms before recording.' };
  if (!s.projectId) return { ok: false, status: 409, message: 'This meeting has no show to save the recording in' };
  if (!env.R2_ENDPOINT || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY) return { ok: false, status: 503, message: comingSoon('Recording meetings') };
  const recordingId = `meeting-${sessionId}-${Date.now()}`;
  const key = programKey(sessionId, recordingId);
  try {
    const egressId = await startEgress(sessionId, key, { layout: MEETING_LAYOUT, meeting: true });
    const startedAt = new Date();
    // Claimed only if nobody started one meanwhile; a loser stops its own egress.
    const claimed = await Session.updateOne(
      { _id: sessionId, 'programRecording.egressId': { $exists: false } },
      { $set: { programRecording: { egressId, recordingId, key, startedAt } } },
    );
    if (claimed.modifiedCount === 0) {
      await stopLoser(egressId);
      return { ok: true };
    }
    await markAssembling({ sessionId, recordingId, startedAt, projectId: String(s.projectId), userId: String(s.userId), name: s.name ? `${s.name} (recording)` : 'Meeting recording' });
    logger.info('Meeting recording started', { sessionId, egressId });
    await pushMeetingRoom(sessionId);
    return { ok: true };
  } catch (error) {
    logger.error('Meeting recording failed to start', { sessionId, error: (error as Error).message });
    return { ok: false, status: 502, message: 'The video server could not start recording this meeting' };
  }
}

async function stopLoser(egressId: string): Promise<void> {
  try {
    const { egressClient } = await import('./livekitServer');
    await (await egressClient()).stopEgress(egressId);
  } catch (error) {
    logger.warn('Duplicate meeting recording not stopped', { egressId, error: (error as Error).message });
  }
}

/** Stops the meeting's recording, if one runs, and hands the file to the queue. Never throws. */
export async function stopMeetingRecording(sessionId: string): Promise<void> {
  await stopProgramRecording(sessionId);
  await pushMeetingRoom(sessionId);
}
