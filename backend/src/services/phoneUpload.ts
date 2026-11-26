import mongoose from 'mongoose';
import { PhoneUpload } from '../models/PhoneUpload';
import { MultipartUpload } from '../models/MultipartUpload';
import { hashPhoneToken, looksLikePhoneToken, newPhoneToken, phoneLinkExpiry, phoneLinkState } from '../utils/phoneUploadToken';

/**
 * "From your phone" in Add recordings: a short-lived link (30 minutes,
 * revocable) that lets a phone add files to one show through the normal
 * resumable route (/api/uploads/multipart, middleware/phoneUploadAuth.ts).
 * Every upload made with the link carries its id, so the desktop dialog can
 * list them as they arrive and the phone can only touch its own uploads.
 */

export interface PhoneGrant { id: string; userId: string; projectId: string; expiresAt: Date }

/** A new link for one show; any earlier link of the same person for that show stops working. */
export async function createPhoneLink(userId: string, projectId: string, now = Date.now()): Promise<{ id: string; token: string; expiresAt: Date }> {
  await PhoneUpload.updateMany({ userId, projectId, revokedAt: null, expiresAt: { $gt: new Date(now) } }, { $set: { revokedAt: new Date(now) } });
  const { token, hash } = newPhoneToken();
  const doc = await PhoneUpload.create({ tokenHash: hash, userId, projectId, expiresAt: phoneLinkExpiry(now) });
  return { id: String(doc._id), token, expiresAt: doc.expiresAt };
}

/** The link behind a token, or null when it is malformed, unknown, expired or turned off. */
export async function openPhoneLink(token: unknown, now = Date.now()): Promise<PhoneGrant | null> {
  if (!looksLikePhoneToken(token)) return null;
  const doc = await PhoneUpload.findOne({ tokenHash: hashPhoneToken(token) }).lean<{ _id: unknown; userId: unknown; projectId: unknown; expiresAt: Date; revokedAt?: Date }>();
  if (!doc || phoneLinkState(doc, now) !== 'open') return null;
  return { id: String(doc._id), userId: String(doc.userId), projectId: String(doc.projectId), expiresAt: doc.expiresAt };
}

async function ownLink(userId: string, id: string) {
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  return PhoneUpload.findOne({ _id: id, userId });
}

/** Turns a link off at once; files already on their way are kept. False when it is not the caller's. */
export async function revokePhoneLink(userId: string, id: string): Promise<boolean> {
  const doc = await ownLink(userId, id);
  if (!doc) return false;
  if (!doc.revokedAt) { doc.revokedAt = new Date(); await doc.save(); }
  return true;
}

export interface PhoneFile { id: string; name: string; size: number; loaded: number; state: 'uploading' | 'done' | 'failed' | 'cancelled'; recordingId?: string; error?: string }

interface UploadLean { uploadId: string; fileName: string; fileSize: number; status: string; error?: string; recordingId?: unknown; completedParts?: Array<{ size?: number }> }

const stateOf = (status: string): PhoneFile['state'] => (status === 'completed' ? 'done' : status === 'failed' ? 'failed' : status === 'aborted' ? 'cancelled' : 'uploading');

/** What the desktop dialog shows for a link: its state and every file sent with it, oldest first. */
export async function phoneLinkStatus(userId: string, id: string, now = Date.now()): Promise<{ state: string; expiresAt: Date; files: PhoneFile[] } | null> {
  const doc = await ownLink(userId, id);
  if (!doc) return null;
  const uploads = await MultipartUpload.find({ phoneUploadId: doc._id })
    .select('uploadId fileName fileSize status error recordingId completedParts.size').sort({ createdAt: 1 }).limit(100).lean<UploadLean[]>();
  const files = uploads.map((u): PhoneFile => {
    const state = stateOf(u.status);
    const loaded = state === 'done' ? u.fileSize : (u.completedParts ?? []).reduce((s, p) => s + (Number(p.size) || 0), 0);
    return {
      id: u.uploadId, name: u.fileName, size: u.fileSize, loaded: Math.min(loaded, u.fileSize), state,
      ...(u.recordingId ? { recordingId: String(u.recordingId) } : {}), ...(state === 'failed' && u.error ? { error: u.error } : {}),
    };
  });
  return { state: phoneLinkState(doc, now), expiresAt: doc.expiresAt, files };
}
