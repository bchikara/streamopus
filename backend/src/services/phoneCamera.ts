import mongoose from 'mongoose';
import { PhoneCamera, type IPhoneCamera } from '../models/PhoneCamera';
import type { ISession } from '../models/Session';
import { findSessionRole } from './sessionAccess';
import { holdOf } from './trust/holds';
import { wasRemoved, keepOutOfRooms } from './livekitKick';
import { policyForSession } from './recordingPolicy';
import { isAudioOnlyTake } from './recordingMode';
import { mayRecordLocally } from '../utils/recordingPolicy';
import {
  cameraLinkExpiry, cameraLinkState, claimable, hashCameraKey, hashCameraLink, looksLikeCameraKey, looksLikeCameraLink,
  newCameraKey, newCameraLinkToken, phoneIdentity, type CameraLinkState,
} from '../utils/phoneCameraToken';
import { logger } from '../utils/logger';

/**
 * "Use your phone as a camera" (tracker live-multi-camera). Riverside's and
 * StreamYard's pattern: the studio shows a QR code; the phone opens it with no
 * sign-in and becomes one more camera of the person who asked for it, never a
 * participant of its own. Every call from the phone is checked again here:
 * the link not turned off, the session still running, its owner still on the
 * session and not removed. LiveKit grants are publish-only (camera), no
 * subscribing, no data (controllers/phoneCameraController.ts).
 */

const DAY_MS = 24 * 3600_000;
const SEEN_EVERY_MS = 20_000;
/** Kept while connected; a running phone pushes this along (`seenAt`). */
const CONNECTED_KEEP_MS = 2 * DAY_MS;
/** Takes remembered per phone (one per take of the show). */
const MAX_TAKES = 200;

export type CameraRole = 'host' | 'producer' | 'guest';
export interface CameraGrant {
  id: string; userId: string; sessionId: string; projectId: string | null; role: CameraRole; onStage: boolean;
  /** Takes this phone was told to record; its segments may go only to these. */
  takes: string[];
  session: ISession;
}

const live = (s: ISession): boolean => s.status !== 'ended' && s.status !== 'cancelled' && s.kind !== 'meeting';

/** Is `userId` on this running show (not removed, its host not suspended)? Their role when so. */
async function ownerAccess(sessionId: string, userId: string): Promise<{ session: ISession; role: CameraRole } | null> {
  const access = await findSessionRole(sessionId, userId);
  if (!access || !live(access.session) || wasRemoved(access.session, userId)) return null;
  if (await holdOf({ ownerId: access.session.userId })) return null;
  return { session: access.session, role: access.role as CameraRole };
}

/** A new link for this person in this session; their earlier phone (link or connected) is turned off. */
export async function createCameraLink(userId: string, sessionId: string, now = Date.now()): Promise<{ id: string; token: string; expiresAt: Date } | null> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return null;
  const access = await ownerAccess(sessionId, userId);
  if (!access) return null;
  await revokeCameras({ sessionId, userId }, 'replaced', now);
  const { token, hash } = newCameraLinkToken();
  const expiresAt = cameraLinkExpiry(now);
  const doc = await PhoneCamera.create({
    tokenHash: hash, userId, sessionId, projectId: access.session.projectId ?? undefined, expiresAt, onStage: false,
    purgeAt: new Date(expiresAt.getTime() + DAY_MS),
  });
  return { id: String(doc._id), token, expiresAt };
}

/**
 * The phone spends the link (once) and gets its device key. A second open of
 * the same link, by anyone, is refused: the link is single use.
 */
export async function claimCameraLink(token: unknown, now = Date.now()): Promise<{ key: string } | null> {
  if (!looksLikeCameraLink(token)) return null;
  const found = await PhoneCamera.findOne({ tokenHash: hashCameraLink(token) }).lean<IPhoneCamera>();
  if (!found || !claimable(found, now)) return null;
  if (!(await ownerAccess(String(found.sessionId), String(found.userId)))) return null;
  const { key, hash } = newCameraKey();
  // Conditional on still unspent: two phones racing the same link, one wins.
  const won = await PhoneCamera.updateOne(
    { _id: found._id, claimedAt: { $exists: false }, revokedAt: { $exists: false }, expiresAt: { $gt: new Date(now) } },
    { $set: { claimedAt: new Date(now), seenAt: new Date(now), keyHash: hash, purgeAt: new Date(now + CONNECTED_KEEP_MS) } },
  );
  return won.modifiedCount === 1 ? { key } : null;
}

/** The phone behind a device key, checked against the session and its owner now; null closes it. */
export async function openCamera(key: unknown, now = Date.now()): Promise<CameraGrant | null> {
  if (!looksLikeCameraKey(key)) return null;
  const doc = await PhoneCamera.findOne({ keyHash: hashCameraKey(key) }).lean<IPhoneCamera>();
  if (!doc || cameraLinkState(doc, now) !== 'connected') return null;
  const userId = String(doc.userId);
  const sessionId = String(doc.sessionId);
  const access = await ownerAccess(sessionId, userId);
  if (!access) {
    // The show ended or its owner was taken off it: turn the phone off for good.
    await revokeCameras({ sessionId, userId }, 'closed', now);
    return null;
  }
  if (!doc.seenAt || now - doc.seenAt.getTime() > SEEN_EVERY_MS) {
    await PhoneCamera.updateOne({ _id: doc._id }, { $set: { seenAt: new Date(now), purgeAt: new Date(now + CONNECTED_KEEP_MS) } });
  }
  return {
    id: String(doc._id), userId, sessionId, projectId: doc.projectId ? String(doc.projectId) : null, role: access.role, onStage: Boolean(doc.onStage),
    takes: Array.isArray(doc.takes) ? doc.takes : [], session: access.session,
  };
}

/**
 * Turns phones off at once (a session's, or one person's in it) and takes them
 * out of the video room, again until any token they hold has expired.
 * Returns how many were turned off.
 */
export async function revokeCameras(where: { sessionId: string; userId?: string }, reason: string, now = Date.now()): Promise<number> {
  if (!mongoose.Types.ObjectId.isValid(where.sessionId)) return 0;
  const filter: Record<string, unknown> = { sessionId: where.sessionId, revokedAt: { $exists: false } };
  if (where.userId) filter.userId = where.userId;
  const open = await PhoneCamera.find(filter).select('userId claimedAt').lean<Array<{ _id: unknown; userId: unknown; claimedAt?: Date }>>();
  if (!open.length) return 0;
  await PhoneCamera.updateMany({ _id: { $in: open.map((o) => o._id) } }, { $set: { revokedAt: new Date(now), revokeReason: reason.slice(0, 40), onStage: false, purgeAt: new Date(now + DAY_MS) } });
  for (const o of open) if (o.claimedAt) keepOutOfRooms(where.sessionId, phoneIdentity(String(o.userId)), 0);
  logger.info('Phone cameras turned off', { sessionId: where.sessionId, count: open.length, reason });
  return open.length;
}

/** Revocation that never throws (socket handlers, session end). */
export function revokeCamerasQuietly(where: { sessionId: string; userId?: string }, reason: string): void {
  void revokeCameras(where, reason).catch((e: Error) => logger.warn('Phone cameras not turned off', { ...where, error: e.message }));
}

export interface CameraStatus { id: string; state: CameraLinkState; expiresAt: string; onStage: boolean; seenAt: string | null }

/** The caller's own phone in this session, newest first: what the studio dialog shows. */
export async function myCamera(userId: string, sessionId: string, now = Date.now()): Promise<CameraStatus | null> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return null;
  const doc = await PhoneCamera.findOne({ userId, sessionId }).sort({ createdAt: -1 }).lean<IPhoneCamera>();
  if (!doc) return null;
  return { id: String(doc._id), state: cameraLinkState(doc, now), expiresAt: doc.expiresAt.toISOString(), onStage: Boolean(doc.onStage), seenAt: doc.seenAt ? doc.seenAt.toISOString() : null };
}

/** Turns the caller's own phone off. False when it is not theirs. */
export async function revokeMine(userId: string, id: string): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(id)) return false;
  const doc = await PhoneCamera.findOne({ _id: id, userId }).select('sessionId').lean<{ sessionId: unknown }>();
  if (!doc) return false;
  await revokeCameras({ sessionId: String(doc.sessionId), userId }, 'turned-off');
  return true;
}

/** Puts a connected phone on or off stage (the crew's call, checked by the socket handler). False when there is none. */
export async function setCameraOnStage(sessionId: string, ownerId: string, on: boolean): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(sessionId) || !mongoose.Types.ObjectId.isValid(ownerId)) return false;
  const r = await PhoneCamera.updateOne({ sessionId, userId: ownerId, revokedAt: { $exists: false }, claimedAt: { $exists: true } }, { $set: { onStage: on } });
  return r.matchedCount === 1;
}

/** Owners whose connected phone the crew put on stage. */
export async function phonesOnStage(sessionId: string): Promise<string[]> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return [];
  const rows = await PhoneCamera.find({ sessionId, onStage: true, revokedAt: { $exists: false }, claimedAt: { $exists: true } }).select('userId').lean<Array<{ userId: unknown }>>();
  return rows.map((r) => String(r.userId));
}

/** Connected phones of a session, for the crew's list: owner and whether on stage. */
export async function connectedPhones(sessionId: string): Promise<Array<{ userId: string; onStage: boolean }>> {
  if (!mongoose.Types.ObjectId.isValid(sessionId)) return [];
  const rows = await PhoneCamera.find({ sessionId, revokedAt: { $exists: false }, claimedAt: { $exists: true } }).select('userId onStage').lean<Array<{ userId: unknown; onStage?: boolean }>>();
  return rows.map((r) => ({ userId: String(r.userId), onStage: Boolean(r.onStage) }));
}

export interface PhoneTake { id: string; startedAt: number; pausedAt: number | null; pauses: Array<{ from: number; to: number }>; videoQuality: string }

/**
 * The take the phone should be recording now, or null. The phone records
 * while a take runs and its owner is recorded (the host; a guest on stage;
 * anyone whose phone is on stage), within the session's recording policy, and
 * never in an audio-only take.
 */
export async function phoneTake(grant: CameraGrant): Promise<PhoneTake | null> {
  const s = grant.session;
  if (!s.recordingActive || !s.activeRecordingId || !s.recordingStartTime) return null;
  const onStage = grant.role === 'host' || (s.stage ?? []).some((id) => String(id) === grant.userId) || grant.onStage;
  if (!onStage) return null;
  if (!mayRecordLocally(grant.role, await policyForSession(grant.sessionId))) return null;
  if (await isAudioOnlyTake(grant.sessionId, s.activeRecordingId)) return null;
  // Remembered: the phone may upload this take's segments, also after it ended (a short take's only segment goes up at its end).
  if (!grant.takes.includes(s.activeRecordingId)) {
    await PhoneCamera.updateOne({ _id: grant.id }, { $push: { takes: { $each: [s.activeRecordingId], $slice: -MAX_TAKES } } });
  }
  return {
    id: s.activeRecordingId,
    startedAt: s.recordingStartTime.getTime(),
    pausedAt: s.recordingPausedAt ? s.recordingPausedAt.getTime() : null,
    pauses: (s.recordingPauses ?? []).map((p) => ({ from: p.from.getTime(), to: p.to.getTime() })),
    videoQuality: s.recordingQuality?.videoQuality ?? '1080p',
  };
}
