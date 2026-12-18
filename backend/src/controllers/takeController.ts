import { Request, Response } from 'express';
import { MultipartUpload } from '../models/MultipartUpload';
import { stampForSession } from '../services/takeSelection';
import Session from '../models/Session';
import { addTakeAssemblyJob } from '../queues/takeAssemblyQueue';
import { assertTakeOpen, ensureRecording, setTakePart, takePartKey, takeStatusFor, TakeLocked } from '../services/takeParts';
import { isAudioOnlyTake } from '../services/recordingMode';
import { isRehearsalTake } from '../services/attendeeState';
import { rehearsalTakeName } from '../utils/rehearsal';
import { takePausesOf } from '../services/takeControl';
import { missingSegmentIndexes, parseLost, stillExpected, type LostMap } from '../services/takeGaps';
import { logger } from '../utils/logger';
import { Recording } from '../models/Project';

/**
 * True when a take with no session would share its id with someone else's take (security review 2026-12-12). A take
 * with no session is its maker's alone, so its id may not be used anywhere by another person's segments, by any
 * session's segments, or by a Recording of a session or one this person has no part in. Checked across every show:
 * a take id seen in a studio broadcast must never let someone tie a take of their own show to that take. (Their own
 * take moved to another show still completes again: it is matched by their part, not by show.)
 */
export async function looseTakeShared(clientId: string, userId: string): Promise<boolean> {
  if (!/^[0-9a-f]{24}$/i.test(userId)) return true;
  const [upload, recording] = await Promise.all([
    MultipartUpload.exists({ recordingClientId: clientId, $or: [{ userId: { $ne: userId } }, { sessionId: { $ne: null } }] }),
    Recording.exists({ tempRecordingId: clientId, $or: [{ sessionId: { $ne: null } }, { [`takeParts.${userId}`]: { $exists: false } }] }),
  ]);
  return Boolean(upload || recording);
}

/**
 * POST /api/recordings/takes/:clientId/complete
 *
 * The client's authoritative "this take is over" signal (S-1). Segments upload
 * out of order, so no single segment upload can know the take has ended; only
 * the recorder knows how many segments each stream produced.
 *
 * Body: { name?: string, startedAt?: number, streams: { camera?: n, screen?: n, audio?: n },
 *         lost?: { camera?: [{ index, startMs, durationMs }] } }
 *
 * `lost` names segments the browser could never upload: the take is assembled
 * without them, the hole filled and recorded (services/takeGaps.ts). Any other
 * missing segment is answered 409: it may still be landing, and the client
 * waits a grace period before declaring it lost.
 *
 * Ownership is enforced by reading only the caller's own uploads, and project /
 * session come from those uploads rather than the request body, so a client
 * cannot attach a take to someone else's studio.
 */

const STREAMS = ['camera', 'screen', 'screen2', 'screen3', 'audio', 'wav', 'phone', 'music'] as const;
type TakeStream = typeof STREAMS[number];
const MAX_SEGMENTS = 2000;

function parseStreams(body: unknown): Partial<Record<TakeStream, number>> | null {
  const raw = (body as { streams?: unknown })?.streams;
  if (!raw || typeof raw !== 'object') return null;
  const out: Partial<Record<TakeStream, number>> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!(STREAMS as readonly string[]).includes(key)) return null;
    if (!Number.isInteger(value) || (value as number) < 1 || (value as number) > MAX_SEGMENTS) return null;
    out[key as TakeStream] = value as number;
  }
  return Object.keys(out).length ? out : null;
}

async function findMissing(clientId: string, userId: string, streams: Partial<Record<TakeStream, number>>, lost: LostMap, sessionId?: string) {
  const missing: Partial<Record<TakeStream, number[]>> = {};
  for (const [streamType, declared] of Object.entries(streams) as [TakeStream, number][]) {
    const present = await MultipartUpload.distinct('segmentIndex', {
      recordingClientId: clientId, userId, streamType, status: 'completed', ...(sessionId ? { sessionId } : {}),
    }) as number[];
    const gaps = stillExpected(missingSegmentIndexes(present, declared), lost[streamType]);
    if (gaps.length) missing[streamType] = gaps;
  }
  return missing;
}

/** True while the anchor's session is recording this very take. */
async function takeRunning(sessionId: unknown, clientId: string): Promise<boolean> {
  if (!sessionId) return false;
  return Boolean(await Session.exists({ _id: sessionId, recordingActive: true, activeRecordingId: clientId }));
}

/**
 * True when this person's segments of the take must not be assembled (security review rounds 4 to 8). Session
 * takes are made by the server (services/takeSelection.ts stampTakeStart: the id, the stamp, and the Recording
 * bound to the session). The anchor's session must have stamped this take, with no exception for anyone, and every
 * segment of theirs must be under it. A take with no session must be the caller's alone, across every show
 * (looseTakeShared).
 */
export async function takeRefused(anchorSessionId: unknown, clientId: string, userId: string): Promise<boolean> {
  if (!anchorSessionId) return looseTakeShared(clientId, userId);
  const s = await stampForSession(anchorSessionId, clientId);
  if (!s?.stamp) return true;
  return Boolean(await MultipartUpload.exists({ recordingClientId: clientId, userId, segmentIndex: { $exists: true }, sessionId: { $ne: anchorSessionId } }));
}

/**
 * The device came back after the server finished its part without it (services/autoDeclare.ts): forget what was
 * built from the backup or around the gaps, so assembly builds the part again from the device's full recording.
 */
async function upgradeAutoPart(recordingId: string, part: string): Promise<void> {
  // Never on an approved take or one in the Trash: the approved media stays as it is (the upgrade is skipped).
  await assertTakeOpen(recordingId);
  const doc = await Recording.findById(recordingId).select(`takeParts.${part}.auto`).lean<{ takeParts?: Record<string, { auto?: unknown }> }>();
  if (!doc?.takeParts?.[part]?.auto) return;
  await Recording.updateOne({ _id: recordingId }, { $unset: { [`takeParts.${part}.streams`]: 1, [`takeParts.${part}.auto`]: 1, [`takeParts.${part}.gaps`]: 1 }, $set: { [`takeParts.${part}.upgradedAt`]: new Date() } });
  logger.info('Take part upgraded: the device came back with its recording', { recordingId });
}

export const completeTake = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = req.user!.userId;
    const clientId = String(req.params.clientId || '');
    if (!clientId || clientId.length > 200) {
      res.status(400).json({ success: false, message: 'Invalid take id' });
      return;
    }
    const streams = parseStreams(req.body);
    // A phone camera declares only its own stream; nobody else may declare it (middleware/phoneCameraAuth.ts).
    const phone = Boolean(req.phoneCamera);
    if (streams && (phone ? Object.keys(streams).some((k) => k !== 'phone') : 'phone' in streams)) {
      res.status(403).json({ success: false, message: 'That stream is not yours to declare' });
      return;
    }
    if (!streams) {
      res.status(400).json({ success: false, message: 'streams must map camera/screen/audio to a segment count of at least 1' });
      return;
    }
    const lost = parseLost(req.body?.lost, streams);
    if (!lost) {
      res.status(400).json({ success: false, message: 'lost must list segments of the declared streams with their timing' });
      return;
    }

    const anchor = await MultipartUpload.findOne({ recordingClientId: clientId, userId, segmentIndex: { $exists: true }, ...(phone ? { phoneCameraId: req.phoneCamera!.id } : {}) })
      .select('projectId sessionId');
    if (!anchor) {
      res.status(404).json({ success: false, message: 'No uploaded segments for this take' });
      return;
    }
    // One take, one session (security review 2026-12-11): segments of this take id sent under another session are refused,
    // never mixed in; a session take must be one its session stamped; a take with no session must be the caller's alone.
    if (await takeRefused(anchor.sessionId, clientId, String(userId))) {
      res.status(409).json({ success: false, message: 'This take does not belong to this session.' });
      return;
    }
    // Not while the take runs (security review round 7): the host may still leave something out, which applies to the whole take.
    if (await takeRunning(anchor.sessionId, clientId)) {
      res.status(409).json({ success: false, code: 'take-running', message: 'This take is still recording. Finish it after it stops.' });
      return;
    }

    // No "already ready" shortcut: the Recording is shared by every participant
    // of the take, so it being ready says nothing about THIS user's tracks. The
    // assembly job skips tracks that already exist, which makes a repeat call safe.
    const missing = await findMissing(clientId, userId, streams, lost, anchor.sessionId ? String(anchor.sessionId) : undefined);
    if (Object.keys(missing).length) {
      // Never stitch across a gap nobody declared: a gapped take would look complete and be silently wrong.
      res.status(409).json({ success: false, message: 'Some segments have not finished uploading', missing });
      return;
    }

    const name = typeof req.body?.name === 'string' && req.body.name.trim() ? req.body.name.trim().slice(0, 200) : 'Recording';
    const startedAt = Number.isFinite(req.body?.startedAt) ? Number(req.body.startedAt) : undefined;
    const sessionId = anchor.sessionId ? String(anchor.sessionId) : undefined;
    const pauses = await takePausesOf(sessionId, clientId);
    const data = {
      recordingClientId: clientId,
      userId: String(userId),
      projectId: String(anchor.projectId),
      sessionId: anchor.sessionId ? String(anchor.sessionId) : undefined,
      // A take recorded during a rehearsal is named as one in the Library (utils/rehearsal.ts).
      name: (await isRehearsalTake(sessionId, clientId)) ? rehearsalTakeName(name) : name,
      streams,
      ...(Object.keys(lost).length ? { lost } : {}),
      startedAt,
      audioOnly: await isAudioOnlyTake(sessionId, clientId),
      ...(pauses.length ? { pauses } : {}),
      ...(phone ? { part: 'phone' as const } : {}),
    };
    // Registered before the job runs, so the Recording stays "processing" until
    // every participant who declared a take has been assembled.
    const recording = await ensureRecording(data);
    await upgradeAutoPart(String(recording._id), takePartKey(data.userId, data.part));
    await setTakePart(String(recording._id), takePartKey(data.userId, data.part), 'assembling');
    const job = await addTakeAssemblyJob(data);

    res.status(202).json({ success: true, jobId: String(job.id), status: 'assembling' });
  } catch (error) {
    if (error instanceof TakeLocked) {
      res.status(error.reason === 'approved' ? 409 : 404).json({ success: false, code: error.reason, message: error.message });
      return;
    }
    logger.error('POST /api/recordings/takes/:clientId/complete failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not complete the take' });
  }
};

/**
 * GET /api/recordings/takes/:clientId/status
 *
 * The caller's own part of a take after it was declared complete: assembling,
 * ready or error. The client polls this so "saved" is shown only once the
 * stitched tracks really exist, and a failed assembly reaches the user.
 */
export const getTakeStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const clientId = String(req.params.clientId || '');
    if (!clientId || clientId.length > 200) {
      res.status(400).json({ success: false, message: 'Invalid take id' });
      return;
    }
    const status = await takeStatusFor(clientId, takePartKey(String(req.user!.userId), req.phoneCamera ? 'phone' : undefined));
    if (!status) {
      // No take at all (purged, or deleted for good): the device may forget its copy. Otherwise their part was never declared.
      const gone = !(await Recording.exists({ tempRecordingId: clientId }));
      res.status(404).json({ success: false, state: gone ? 'gone' : 'none', message: 'No take of yours with this id' });
      return;
    }
    res.json({ success: true, ...status });
  } catch (error) {
    logger.error('GET /api/recordings/takes/:clientId/status failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not read the take' });
  }
};
