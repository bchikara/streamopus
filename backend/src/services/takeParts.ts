import mongoose from 'mongoose';
import { Recording, IRecording } from '../models/Project';
import { noteActivationForShow } from './onboarding/activation';
import type { TakeAssemblyJob } from '../types/jobs';
import type { TakeGap } from './takeGaps';
import { recordActivity } from './activity';
import { TAKE_PLACEHOLDER_NAME } from './takeSelection';
import { isApproved } from './approvals/gates';
import { IN_TRASH } from '../utils/trashRules';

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
  /** Declared by the server after the device left with parts unsent (services/autoDeclare.ts); `lostSec` of the primary stream did not arrive. */
  auto?: { at: Date; lostSec: number };
  /** The device came back and its full recording replaced what the server built without it. */
  upgradedAt?: Date;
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

const PERSON_KEY = /^(phone-)?[0-9a-f]{24}$/i;

const partPath = (userId: string) => {
  if (userId !== PROGRAM_PART && !PERSON_KEY.test(userId)) throw new Error(`Invalid participant id for a take: ${userId}`);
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
/** A take's Recording belongs to one session for good (rec-selective-mixminus): its selection stamp is read from it. */
export class TakeSessionMismatch extends Error {}

/**
 * A take nobody may change now (security review 2026-12-18): in the Trash, or approved and locked. A late device
 * upload, the server's own finish (services/autoDeclare.ts) and the backup fill never touch its media.
 */
export class TakeLocked extends Error {
  constructor(readonly reason: 'approved' | 'trashed') { super(reason === 'approved' ? 'This take is approved and locked.' : 'This take is in the Trash.'); }
}

/**
 * The filter every write that builds a take's media carries (security review 2026-12-18): not in the Trash and not
 * approved. A take locked while its assembly runs matches nothing, so the write does nothing and the old media stays.
 */
export const OPEN_TAKE = { deletedAt: null, mediaLockedAt: null } as const;

/** Throws TakeLocked for a take in the Trash or approved; every path that builds a take's media asks first. */
export async function assertTakeOpen(recordingId: unknown): Promise<void> {
  if (await Recording.exists({ _id: recordingId, ...IN_TRASH })) throw new TakeLocked('trashed');
  if (await isApproved('take', recordingId)) throw new TakeLocked('approved');
}

/** The same question without throwing. */
export async function takeLocked(recordingId: unknown): Promise<boolean> {
  return (await lockOf(recordingId)) !== null;
}

/** Why the take cannot change now, or null. */
export async function lockOf(recordingId: unknown): Promise<'trashed' | 'approved' | null> {
  try { await assertTakeOpen(recordingId); return null; } catch (e) { if (e instanceof TakeLocked) return e.reason; throw e; }
}

const sameSession = (rec: { sessionId?: unknown } | null, sessionId: string | undefined) => String(rec?.sessionId ?? '') === String(sessionId ?? '');

/**
 * The take's Recording wherever it is now. A take moved to another show (controllers/libraryMoveController.ts) keeps
 * its Recording, so it is never looked up by the show it was made in (the job's `projectId`, read from its uploads):
 * a session take by its session, a take with no session by its people (a part of this person's or of their phone).
 */
async function findTake(data: TakeAssemblyJob): Promise<{ _id: mongoose.Types.ObjectId } | null> {
  if (data.sessionId) {
    return Recording.findOne({ tempRecordingId: data.recordingClientId, sessionId: data.sessionId }).select('_id').lean<{ _id: mongoose.Types.ObjectId }>();
  }
  const people = [data.userId, `phone-${data.userId}`].filter((k) => PERSON_KEY.test(k)).map((k) => ({ [`takeParts.${k}`]: { $exists: true } }));
  if (!people.length) return null;
  return Recording.findOne({ tempRecordingId: data.recordingClientId, sessionId: null, $or: people }).select('_id').lean<{ _id: mongoose.Types.ObjectId }>();
}

const takeSettings = (data: TakeAssemblyJob): Record<string, unknown> => ({
  ...(data.audioOnly ? { audioOnly: true } : {}),
  ...(data.pauses?.length ? { pauses: data.pauses } : {}),
});

function noteTake(data: TakeAssemblyJob, recording: IRecording): void {
  const projectId = String(recording.projectId);
  void recordActivity({ actorId: data.userId, action: 'take.created', target: { kind: 'take', id: recording._id, name: recording.name }, where: { projectId }, detail: 'recorded in the studio' });
  noteActivationForShow(projectId, 'firstTakeAt');
}

export async function ensureRecording(data: TakeAssemblyJob): Promise<IRecording> {
  // A session take's Recording is made by the server at the take's start, bound to its session
  // (services/takeSelection.ts stampTakeStart, which also copies the take's music facts): here it is only ever
  // joined, never made, and a caller naming another session (or none) never joins or changes it.
  const found = await findTake(data);
  if (data.sessionId && !found) throw new TakeSessionMismatch(`Take ${data.recordingClientId} was not started by this session`);
  if (!found) return createLooseTake(data);
  await assertTakeOpen(found._id);
  // The first part to arrive names a take made at its start.
  if (data.name) await Recording.updateOne({ _id: found._id, name: TAKE_PLACEHOLDER_NAME }, { $set: { name: data.name } });
  const settings = takeSettings(data);
  const recording = Object.keys(settings).length
    ? await Recording.findOneAndUpdate({ _id: found._id }, { $set: settings }, { new: true })
    : await Recording.findById(found._id);
  if (!recording) throw new Error(`Take ${data.recordingClientId} was removed`);
  noteTake(data, recording);
  return recording;
}

/** A take with no session, made by its first completion in the show its uploads name. */
async function createLooseTake(data: TakeAssemblyJob): Promise<IRecording> {
  const filter = { tempRecordingId: data.recordingClientId, projectId: data.projectId };
  const settings = takeSettings(data);
  try {
    // Never matches a session take: one with this id in the show lands on the unique index and is refused below.
    const recording = await Recording.findOneAndUpdate(
      { ...filter, sessionId: null },
      {
        $setOnInsert: {
          projectId: data.projectId, tempRecordingId: data.recordingClientId, name: data.name, duration: 0, status: 'processing',
          trackIds: [], tracks: [], participants: [], recordingStartedAt: data.startedAt ? new Date(data.startedAt) : new Date(),
        },
        ...(Object.keys(settings).length ? { $set: settings } : {}),
      },
      { upsert: true, new: true },
    );
    if (!recording) throw new Error(`Could not create recording for take ${data.recordingClientId}`);
    noteTake(data, recording);
    return recording;
  } catch (error) {
    if ((error as { code?: number }).code !== 11000) throw error;
    const winner = await Recording.findOne(filter);
    if (!winner) throw error;
    if (!sameSession(winner, undefined)) throw new TakeSessionMismatch(`Take ${data.recordingClientId} belongs to a session`);
    return winner;
  }
}

/** Sets one participant's status (keeping their finished streams) and re-derives the Recording's status. */
export async function setTakePart(recordingId: mongoose.Types.ObjectId | string, userId: string, status: TakePartStatus, error?: string): Promise<boolean> {
  const path = partPath(userId);
  // 'ready' says the media is in place: only on a take still open (OPEN_TAKE); the others are bookkeeping.
  const done = await Recording.updateOne({ _id: recordingId, ...(status === 'ready' ? OPEN_TAKE : {}) }, [
    { $set: { [`${path}.status`]: status, [`${path}.error`]: error ?? '', [`${path}.at`]: '$$NOW' } },
    { $set: { status: DERIVED_STATUS } },
  ]);
  return done.matchedCount === 1;
}

/** Records that a stream's tracks are saved and linked, so a retry never redoes or half-redoes it. False: the take was locked meanwhile. */
export async function markStreamDone(recordingId: mongoose.Types.ObjectId | string, userId: string, stream: string, durationSec: number, covered?: TakeStreamDone['covered']): Promise<boolean> {
  const done = await Recording.updateOne({ _id: recordingId, ...OPEN_TAKE }, { $set: { [`${partPath(userId)}.streams.${stream}`]: { durationSec, ...(covered ? { covered } : {}) } } });
  return done.matchedCount === 1;
}

/** Records the holes this participant's take was assembled around (replaces any earlier list). */
export async function setTakeGaps(recordingId: mongoose.Types.ObjectId | string, userId: string, gaps: TakeGap[]): Promise<void> {
  await Recording.updateOne({ _id: recordingId }, { $set: { [`${partPath(userId)}.gaps`]: gaps } });
}

export async function readTakePart(recordingId: mongoose.Types.ObjectId | string, userId: string): Promise<TakePart | null> {
  const doc = await Recording.findById(recordingId).select(partPath(userId)).lean<{ takeParts?: Record<string, TakePart> }>();
  return doc?.takeParts?.[userId] ?? null;
}

/**
 * What the recording device should do with its local copy (frontend lib/recording/backgroundResume.ts):
 *   complete            every part is on the server, built from its own recording: drop the copy, send nothing
 *   trashed / approved  nothing may change the take now: send nothing, KEEP the copy (a restore or a reopen may want it)
 *   auto                the server finished it without the device: send the rest (the upgrade)
 *   assembling / error  as before
 * `gone` (no take at all: purged or deleted for good) is answered by the status route.
 */
export type TakeDeviceState = 'complete' | 'trashed' | 'approved' | 'auto' | 'assembling' | 'error';

export function deviceState(status: TakePartStatus, auto: boolean, lock: 'trashed' | 'approved' | null): TakeDeviceState {
  if (lock) return lock;
  if (status === 'ready') return auto ? 'auto' : 'complete';
  return status;
}

/** This participant's view of a take, for the client to poll after it declared the take complete. */
export async function takeStatusFor(clientId: string, userId: string): Promise<{ recordingId: string; status: TakePartStatus; error?: string; gaps: TakeGap[]; truncated: boolean; auto: boolean; lock: 'trashed' | 'approved' | null; state: TakeDeviceState } | null> {
  const path = partPath(userId);
  const doc = await Recording.findOne({ tempRecordingId: clientId, [path]: { $exists: true } })
    .select(path).lean<{ _id: mongoose.Types.ObjectId; takeParts?: Record<string, TakePart> }>();
  const part = doc?.takeParts?.[userId];
  if (!doc || !part) return null;
  const gaps = Array.isArray(part.gaps) ? part.gaps : [];
  // Locked: the device stops sending. In the Trash it keeps its copy (a restore may still want it); approved, it keeps it too.
  const lock = await lockOf(doc._id);
  // `auto`: the server finished it without the device; the device still sends what it holds (frontend lib/recording/backgroundResume.ts).
  return { recordingId: String(doc._id), status: part.status, error: part.error || undefined, gaps, truncated: gaps.length > 0, auto: Boolean(part.auto), lock, state: deviceState(part.status, Boolean(part.auto), lock) };
}
