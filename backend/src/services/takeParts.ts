import mongoose from 'mongoose';
import { Recording, IRecording } from '../models/Project';
import Session from '../models/Session';
import { noteActivationForShow } from './onboarding/activation';
import type { TakeAssemblyJob } from '../types/jobs';
import type { TakeGap } from './takeGaps';
import { recordActivity } from './activity';
import { TAKE_PLACEHOLDER_NAME } from './takeSelection';

/**
 * One studio take is one Recording shared by everyone in it, but each
 * participant's tracks are assembled by their own job. Their progress lives
 * on the Recording as `takeParts.<userId>`, and the Recording's status is
 * derived from all of them in the same write, so one person finishing never
 * marks the take ready while others are still stitching, and one person's
 * failure never hides everyone else's good tracks (S-1).
 *
 *   any part assembling          -> processing
 *   none assembling, any ready   -> ready (a failed part is reported on its own)
 *   every part failed            -> error
 */

export type TakePartStatus = 'assembling' | 'ready' | 'error';
/** `covered`: the stretches holding real media (not filled holes), on the take's clock; the backup copy fills the rest (services/backupCopy/). */
export interface TakeStreamDone { durationSec: number; covered?: Array<{ fromSec: number; toSec: number }> }
export interface TakePart {
  status: TakePartStatus;
  error?: string;
  at: Date;
  /** Streams whose tracks are fully saved and linked; a retry skips these. */
  streams?: Record<string, TakeStreamDone>;
  /** Stretches filled because their segment never arrived: the take is saved but not whole. */
  gaps?: TakeGap[];
}

const DERIVED_STATUS = {
  $let: {
    vars: { parts: { $map: { input: { $objectToArray: { $ifNull: ['$takeParts', {}] } }, in: '$$this.v.status' } } },
    in: {
      $switch: {
        branches: [
          { case: { $in: ['assembling', '$$parts'] }, then: 'processing' },
          { case: { $in: ['ready', '$$parts'] }, then: 'ready' },
        ],
        default: 'error',
      },
    },
  },
};

/** The take part for the server recording of the finished show (services/programRecording.ts). */
export const PROGRAM_PART = 'program';

const partPath = (userId: string) => {
  if (userId !== PROGRAM_PART && !/^(phone-)?[0-9a-f]{24}$/i.test(userId)) throw new Error(`Invalid participant id for a take: ${userId}`);
  return `takeParts.${userId}`;
};

/** Where one assembly's progress is kept: the person's own part, or `phone-<userId>` for their phone camera. */
export const takePartKey = (userId: string, part?: 'phone'): string => (part === 'phone' ? `phone-${userId}` : userId);

/**
 * Every participant of a session take uploads under the host's take id, so all
 * of their tracks belong to one Recording. Participants complete in parallel;
 * the unique (projectId, tempRecordingId) index makes the loser of an insert
 * race fail with E11000, and it simply reads the winner's document.
 */
/** The take's music facts as the studio stamped them at its start (utils/musicFilter.ts); null for any other take. */
async function takeMusicOf(sessionId: string | undefined, takeId: string): Promise<{ out: boolean; computerSound: boolean } | null> {
  if (!sessionId || !mongoose.Types.ObjectId.isValid(sessionId)) return null;
  const s = await Session.findById(sessionId).select('recordingMusic').lean<{ recordingMusic?: { takeId?: string; out?: boolean; computerSound?: boolean } }>();
  const m = s?.recordingMusic;
  return m && m.takeId === takeId ? { out: Boolean(m.out), computerSound: Boolean(m.computerSound) } : null;
}

/** A take's Recording belongs to one session for good (rec-selective-mixminus): its selection stamp is read from it. */
export class TakeSessionMismatch extends Error {}

const sameSession = (rec: { sessionId?: unknown } | null, sessionId: string | undefined) => String(rec?.sessionId ?? '') === String(sessionId ?? '');

export async function ensureRecording(data: TakeAssemblyJob): Promise<IRecording> {
  const filter = { tempRecordingId: data.recordingClientId, projectId: data.projectId };
  // A session take's Recording is made by the server at the take's start, bound to its session
  // (services/takeSelection.ts stampTakeStart): here it is only ever joined, never made, and a caller naming another
  // session (or none) never joins or changes it.
  const existing = await Recording.findOne(filter).select('sessionId').lean<{ sessionId?: unknown }>();
  if (data.sessionId && !existing) throw new TakeSessionMismatch(`Take ${data.recordingClientId} was not started by this session`);
  if (existing && !sameSession(existing, data.sessionId)) throw new TakeSessionMismatch(`Take ${data.recordingClientId} belongs to another session`);
  // The first part to arrive names a take made at its start.
  if (existing && data.name) await Recording.updateOne({ ...filter, name: TAKE_PLACEHOLDER_NAME }, { $set: { name: data.name } });
  const music = await takeMusicOf(data.sessionId, data.recordingClientId);
  try {
    const recording = await Recording.findOneAndUpdate(
      filter,
      {
        $setOnInsert: {
          projectId: data.projectId,
          sessionId: data.sessionId,
          tempRecordingId: data.recordingClientId,
          name: data.name,
          duration: 0,
          status: 'processing',
          trackIds: [],
          tracks: [],
          participants: [],
          recordingStartedAt: data.startedAt ? new Date(data.startedAt) : new Date(),
          ...(music ? { music } : {}),
        },
        ...(data.audioOnly || data.pauses?.length ? { $set: { ...(data.audioOnly ? { audioOnly: true } : {}), ...(data.pauses?.length ? { pauses: data.pauses } : {}) } } : {}),
      },
      { upsert: true, new: true },
    );
    if (!recording) throw new Error(`Could not create recording for take ${data.recordingClientId}`);
    void recordActivity({ actorId: data.userId, action: 'take.created', target: { kind: 'take', id: recording._id, name: recording.name }, where: { projectId: data.projectId }, detail: 'recorded in the studio' });
    noteActivationForShow(data.projectId, 'firstTakeAt');
    return recording;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const winner = await Recording.findOne(filter);
    if (!winner) throw error;
    if (!sameSession(winner, data.sessionId)) throw new TakeSessionMismatch(`Take ${data.recordingClientId} belongs to another session`);
    return winner;
  }
}

/** Sets one participant's status (keeping their finished streams) and re-derives the Recording's status. */
export async function setTakePart(recordingId: mongoose.Types.ObjectId | string, userId: string, status: TakePartStatus, error?: string): Promise<void> {
  const path = partPath(userId);
  await Recording.updateOne({ _id: recordingId }, [
    { $set: { [`${path}.status`]: status, [`${path}.error`]: error ?? '', [`${path}.at`]: '$$NOW' } },
    { $set: { status: DERIVED_STATUS } },
  ]);
}

/** Records that a stream's tracks are saved and linked, so a retry never redoes or half-redoes it. */
export async function markStreamDone(recordingId: mongoose.Types.ObjectId | string, userId: string, stream: string, durationSec: number, covered?: TakeStreamDone['covered']): Promise<void> {
  await Recording.updateOne({ _id: recordingId }, { $set: { [`${partPath(userId)}.streams.${stream}`]: { durationSec, ...(covered ? { covered } : {}) } } });
}

/** Records the holes this participant's take was assembled around (replaces any earlier list). */
export async function setTakeGaps(recordingId: mongoose.Types.ObjectId | string, userId: string, gaps: TakeGap[]): Promise<void> {
  await Recording.updateOne({ _id: recordingId }, { $set: { [`${partPath(userId)}.gaps`]: gaps } });
}

export async function readTakePart(recordingId: mongoose.Types.ObjectId | string, userId: string): Promise<TakePart | null> {
  const doc = await Recording.findById(recordingId).select(partPath(userId)).lean<{ takeParts?: Record<string, TakePart> }>();
  return doc?.takeParts?.[userId] ?? null;
}

/** This participant's view of a take, for the client to poll after it declared the take complete. */
export async function takeStatusFor(clientId: string, userId: string): Promise<{ recordingId: string; status: TakePartStatus; error?: string; gaps: TakeGap[]; truncated: boolean } | null> {
  const path = partPath(userId);
  const doc = await Recording.findOne({ tempRecordingId: clientId, [path]: { $exists: true } })
    .select(path).lean<{ _id: mongoose.Types.ObjectId; takeParts?: Record<string, TakePart> }>();
  const part = doc?.takeParts?.[userId];
  if (!doc || !part) return null;
  const gaps = Array.isArray(part.gaps) ? part.gaps : [];
  return { recordingId: String(doc._id), status: part.status, error: part.error || undefined, gaps, truncated: gaps.length > 0 };
}
