import Session from '../models/Session';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { capped, EGRESS_STOP_MS } from '../utils/capped';
import { egressClient, syncStageToRoom } from './livekitServer';
import { ensureRecording, setTakePart, PROGRAM_PART } from './takeParts';
import { addProgramRecordingJob } from '../queues/programRecordingQueue';
import { comingSoon } from '../utils/comingSoon';
import { programLayout } from '../utils/musicFilter';

/**
 * The finished show: an optional extra track on a take that looks exactly like
 * what viewers saw (scenes, layout, name tags, brand, overlays), next to the
 * per-person tracks every take already has.
 *
 * A browser cannot record part of its own page, so the web app records the
 * program on the server with the same /egress page the live stream uses
 * (Riverside and StreamYard record their composites server-side too). The
 * host's local recording interface is untouched: the desktop app can later
 * capture its own window and upload the program as a normal take stream instead.
 *
 * Start and stop follow the session's recording state, so every way a take
 * ends (Stop, the host ending the session, the host dropping out) also ends
 * the program recording.
 */

export type ProgramStartResult = { state: 'off' } | { state: 'on' } | { state: 'failed'; reason: string };

export function programKey(sessionId: string, recordingId: string): string {
  return `program/${sessionId}/${recordingId.replace(/[^\w.-]/g, '_')}.mp4`;
}

/**
 * How a file egress draws the room. The show: Cue's /egress page (when configured) at 1080p.
 * A meeting (services/meetingRecording.ts): the page's 'meeting' layout, or LiveKit's own
 * single-speaker template where no Cue page is configured, at 720p.
 */
export interface FileEgressLook { layout: string; meeting?: boolean }

export async function startEgress(sessionId: string, key: string, look: FileEgressLook): Promise<string> {
  const { EncodedFileOutput, EncodedFileType, S3Upload, EncodingOptionsPreset } = await import('livekit-server-sdk');
  const file = new EncodedFileOutput({
    fileType: EncodedFileType.MP4,
    filepath: key,
    output: {
      case: 's3',
      value: new S3Upload({
        accessKey: env.R2_ACCESS_KEY_ID,
        secret: env.R2_SECRET_ACCESS_KEY,
        bucket: env.R2_BUCKET_NAME,
        endpoint: env.R2_ENDPOINT,
        region: 'auto',
        forcePathStyle: true,
      }),
    },
  });
  const client = await egressClient();
  const custom = Boolean(env.EGRESS_TEMPLATE_URL);
  const info = await client.startRoomCompositeEgress(sessionId, file, {
    layout: look.meeting && !custom ? 'single-speaker-light' : look.layout,
    ...(custom ? { customBaseUrl: env.EGRESS_TEMPLATE_URL } : {}),
    encodingOptions: look.meeting ? EncodingOptionsPreset.H264_720P_30 : EncodingOptionsPreset.H264_1080P_30,
  });
  return info.egressId;
}

/**
 * The take's Recording is shared with every participant's tracks; the program
 * is one more part of it, so the Recording stays "processing" until the show
 * file is attached too. Idempotent. Returns the Recording's id.
 */
export async function markAssembling(t: { sessionId: string; recordingId: string; startedAt?: Date; projectId: string; userId: string; name?: string }): Promise<string> {
  const recording = await ensureRecording({
    recordingClientId: t.recordingId,
    userId: t.userId,
    projectId: t.projectId,
    sessionId: t.sessionId,
    name: t.name || 'Recording',
    streams: {},
    startedAt: t.startedAt ? new Date(t.startedAt).getTime() : undefined,
  });
  await setTakePart(String(recording._id), PROGRAM_PART, 'assembling');
  return String(recording._id);
}

/** Called when a take starts. Never throws: the per-person recording goes ahead whatever happens here. */
export async function startProgramRecording(sessionId: string, recordingId: string): Promise<ProgramStartResult> {
  try {
    const session = await Session.findById(sessionId).select('recordProgram audioOnly programRecording projectId userId name recordingMusic');
    // The finished show is a video of the stage; an audio-only take keeps no picture, so it is not made.
    if (!session?.recordProgram || session.audioOnly) return { state: 'off' };
    if (!env.R2_ENDPOINT || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY) {
      return { state: 'failed', reason: comingSoon('Saving the finished show') };
    }
    // A program recording left over from a take that never stopped cleanly is closed out first.
    if (session.programRecording?.egressId) await stopProgramRecording(sessionId);

    const key = programKey(sessionId, recordingId);
    await syncStageToRoom(sessionId);
    const music = session.recordingMusic;
    // 'stage-nomusic': the /egress page leaves Cue's music out of the saved show (Keep music out,
    // utils/musicFilter.ts). The live stream is its own egress and keeps the music.
    const egressId = await startEgress(sessionId, key, { layout: programLayout(Boolean(music?.out && music.takeId === recordingId)) });
    const startedAt = new Date();
    await Session.updateOne({ _id: sessionId }, { $set: { programRecording: { egressId, recordingId, key, startedAt } } });
    // Registered now, not at stop: the host's own tracks often finish assembling before the show file
    // exists, and the Recording must not read "ready" in between.
    if (session.projectId) await markAssembling({ sessionId, recordingId, startedAt, projectId: String(session.projectId), userId: String(session.userId), name: session.name });
    logger.info('Program recording started', { sessionId, recordingId, egressId });
    return { state: 'on' };
  } catch (error) {
    logger.error('Program recording failed to start', { sessionId, recordingId, error: (error as Error).message });
    return { state: 'failed', reason: 'The video server could not start recording the show' };
  }
}

/**
 * Called whenever a take ends. Claims the running program recording in one
 * write (so two stop paths never both handle it), stops the egress, and hands
 * the file to the program-recording queue, which attaches it to the take's
 * Recording once LiveKit has finished writing it. True when this call stopped
 * one (false: nothing was running, or another stop path claimed it). Never throws.
 */
export async function stopProgramRecording(sessionId: string): Promise<boolean> {
  try {
    const prior = await Session.findOneAndUpdate(
      { _id: sessionId, 'programRecording.egressId': { $type: 'string' } },
      { $unset: { programRecording: 1 } },
      { new: false, projection: { programRecording: 1, projectId: 1, userId: 1, name: 1 } },
    );
    const program = prior?.programRecording;
    if (!prior || !program?.egressId) return false;

    try {
      // Capped: LiveKit Egress not answering must not hold the end of the show (the file is collected either way).
      await capped((async () => (await egressClient()).stopEgress(program.egressId))(), EGRESS_STOP_MS, 'Stopping the program recording');
    } catch (error) {
      // Already ended on its own (room closed, limit reached): the queue still collects the file.
      logger.warn('Program recording stop: egress already ended', { egressId: program.egressId, error: (error as Error).message });
    }
    if (!prior.projectId) {
      logger.warn('Program recording has no project to save into', { sessionId, egressId: program.egressId });
      return true;
    }

    const recordingId = await markAssembling({
      sessionId, recordingId: program.recordingId, startedAt: program.startedAt,
      projectId: String(prior.projectId), userId: String(prior.userId), name: prior.name,
    });
    await addProgramRecordingJob({
      egressId: program.egressId,
      recordingId,
      hostUserId: String(prior.userId),
      key: program.key,
      name: prior.name || 'Recording',
    });
    logger.info('Program recording stopped', { sessionId, egressId: program.egressId });
    return true;
  } catch (error) {
    logger.error('Program recording failed to stop', { sessionId, error: (error as Error).message });
    return false;
  }
}
