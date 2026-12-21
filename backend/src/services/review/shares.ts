import mongoose from 'mongoose';
import { MAX_LINKS_PER_TARGET, MAX_MEMBERS, ShareLink, type IShareLink } from '../../models/ShareLink';
import User from '../../models/User';
import { env } from '../../config/env';
import { open, seal } from '../../utils/secretBox';
import { expiryFrom, hashReviewToken, linkState, looksLikeToken, newReviewToken, purgeAtOf, type LinkState } from '../../utils/reviewToken';
import { exportTarget, takeTarget, type Target } from './targets';
import { trashedAny } from '../trash/links';
import { holdOf } from '../trust/holds';
import { readNewPassword } from '../../utils/reviewPass';
import { hashPassword } from '../passwordHash';
import { setLinkPassword } from './linkPassword';
import { closeLinkSockets } from './commentPush';

/**
 * Review links: made, listed, changed and revoked by the owner of the take or
 * export; opened by anyone holding the token (controllers/reviewController).
 */

type Id = mongoose.Types.ObjectId;

export interface ShareView {
  id: string; kind: 'take' | 'export'; targetId: string; title: string; url: string | null; access: 'comment' | 'view';
  expiresAt: string | null; state: LinkState; opens: number; members: number; createdAt: string;
  hasPassword: boolean; allowDownload: boolean;
  /** Follows the edit's newest export (version stack, opt-in). */
  stack: boolean;
  /** Unstacked export link: its own export plus those the owner attached ("Add to this link"); empty otherwise. */
  versionIds: string[];
}

export type ShareLean = Pick<IShareLink, 'kind' | 'recordingId' | 'exportId' | 'editId' | 'ownerId' | 'projectId' | 'sealed' | 'access' | 'expiresAt' | 'revokedAt' | 'suspendedAt' | 'opens' | 'members' | 'createdAt' | 'passHash' | 'passVer' | 'allowDownload' | 'stack' | 'versionIds'> & { _id: Id };

const webBase = () => env.FRONTEND_URL.split(',')[0].trim().replace(/\/$/, '');

export function reviewUrl(sealed: string): string | null {
  try { return `${webBase()}/review/${open(sealed)}`; } catch { return null; }
}

export function viewShare(s: ShareLean, title: string, now = Date.now()): ShareView {
  const state = linkState(s, now);
  return {
    id: String(s._id), kind: s.kind, targetId: String(s.kind === 'take' ? s.recordingId : s.exportId), title,
    url: state === 'open' ? reviewUrl(s.sealed) : null, access: s.access, expiresAt: s.expiresAt ? s.expiresAt.toISOString() : null,
    state, opens: s.opens ?? 0, members: (s.members ?? []).length, createdAt: new Date(s.createdAt).toISOString(),
    hasPassword: Boolean(s.passHash), allowDownload: s.allowDownload === true, stack: s.stack === true,
    versionIds: s.kind === 'export' && !s.stack && s.editId ? [...new Set([String(s.exportId), ...(s.versionIds ?? []).map(String)])] : [],
  };
}

/** The owner's target for a new link: a take of theirs, or a finished video/audio export of theirs. */
export async function ownedShareTarget(kind: unknown, id: unknown, userId: string): Promise<Target | null> {
  const t = kind === 'take' ? await takeTarget(id) : kind === 'export' ? await exportTarget(id) : null;
  return t && t.ownerId === userId ? t : null;
}

export interface NewShare { access: 'comment' | 'view'; expiresAt: Date | null; password: string | null; allowDownload: boolean; stack: boolean }

export function parseNewShare(b: unknown, now = Date.now()): NewShare | { error: string } {
  const body = (b ?? {}) as Record<string, unknown>;
  const access = body.access === undefined ? 'comment' : body.access;
  if (access !== 'comment' && access !== 'view') return { error: "Access must be 'comment' or 'view'" };
  const expiresAt = expiryFrom(body.expiresInDays, now);
  if (expiresAt === undefined) return { error: 'Expiry must be 1, 7 or 30 days, or none' };
  const pass = readNewPassword(body.password ?? null);
  if ('error' in pass) return pass;
  if (body.allowDownload !== undefined && typeof body.allowDownload !== 'boolean') return { error: 'allowDownload must be true or false' };
  if (body.stack !== undefined && typeof body.stack !== 'boolean') return { error: 'stack must be true or false' };
  return { access, expiresAt, password: pass.password, allowDownload: body.allowDownload === true, stack: body.stack === true };
}

export async function createShare(t: Target, kind: 'take' | 'export', input: NewShare): Promise<{ share: ShareLean; token: string } | { error: string; status: number }> {
  const target = kind === 'take' ? { kind, recordingId: t.recordingId } : { kind, exportId: t.exportId };
  const live = await ShareLink.countDocuments({ ownerId: t.ownerId, ...target, revokedAt: { $exists: false } });
  if (live >= MAX_LINKS_PER_TARGET) return { error: 'This has as many links as it can. Revoke one first.', status: 409 };
  const { token, hash } = newReviewToken();
  const row = await ShareLink.create({
    ownerId: t.ownerId, projectId: t.projectId, recordingId: t.recordingId, kind, ...(t.editId ? { editId: t.editId } : {}),
    ...(kind === 'export' ? { exportId: t.exportId } : {}), tokenHash: hash, sealed: seal(token), access: input.access,
    ...(input.expiresAt ? { expiresAt: input.expiresAt, purgeAt: purgeAtOf({ expiresAt: input.expiresAt }) } : {}), members: [],
    ...(input.password ? { passHash: await hashPassword(input.password) } : {}), allowDownload: input.allowDownload,
    // Only an export of an edit has versions to stack.
    ...(kind === 'export' && t.editId ? { stack: input.stack } : {}),
  });
  return { share: row.toObject() as ShareLean, token };
}

/** The owner's links for a take, or for every export of an edit. */
export async function listShares(ownerId: string, filter: { recordingId: Id } | { editId: Id }): Promise<ShareLean[]> {
  const where = 'editId' in filter ? { kind: 'export', editId: filter.editId } : { kind: 'take', recordingId: filter.recordingId };
  return ShareLink.find({ ownerId, ...where }).sort({ createdAt: -1 }).limit(100).lean<ShareLean[]>();
}

export async function ownedShare(id: unknown, ownerId: string): Promise<ShareLean | null> {
  if (typeof id !== 'string' || !mongoose.Types.ObjectId.isValid(id)) return null;
  return ShareLink.findOne({ _id: id, ownerId }).lean<ShareLean>();
}

/** Changes access, expiry, password (`null` clears it) or the download switch of a link that still works. */
export async function updateShare(s: ShareLean, body: unknown, now = Date.now()): Promise<{ error: string } | null> {
  const b = (body ?? {}) as Record<string, unknown>;
  if (linkState(s, now) === 'revoked') return { error: 'This link was revoked. Make a new one.' };
  const set: Record<string, unknown> = {};
  const unset: Record<string, 1> = {};
  if (b.access !== undefined) {
    if (b.access !== 'comment' && b.access !== 'view') return { error: "Access must be 'comment' or 'view'" };
    set.access = b.access;
  }
  if (b.expiresInDays !== undefined) {
    const at = expiryFrom(b.expiresInDays, now);
    if (at === undefined) return { error: 'Expiry must be 1, 7 or 30 days, or none' };
    if (at) { set.expiresAt = at; set.purgeAt = purgeAtOf({ expiresAt: at }); } else { unset.expiresAt = 1; unset.purgeAt = 1; }
  }
  if (b.allowDownload !== undefined) {
    if (typeof b.allowDownload !== 'boolean') return { error: 'allowDownload must be true or false' };
    set.allowDownload = b.allowDownload;
  }
  let password: string | null | undefined;
  if (b.password !== undefined) {
    const p = readNewPassword(b.password);
    if ('error' in p) return p;
    password = p.password;
  }
  if (Object.keys(set).length || Object.keys(unset).length) await ShareLink.updateOne({ _id: s._id }, { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}) });
  if (password !== undefined) await setLinkPassword(s._id, password);
  // A new end date: open pages reconnect so they carry it (socket/reviewSocket.ts closes them when it passes).
  else if (b.expiresInDays !== undefined) closeLinkSockets(String(s._id), 'changed');
  return null;
}

export async function revokeShare(s: ShareLean, now = Date.now()): Promise<void> {
  const revokedAt = new Date(now);
  await ShareLink.updateOne({ _id: s._id, revokedAt: { $exists: false } }, { $set: { revokedAt, purgeAt: purgeAtOf({ revokedAt }) } });
}

/** The link a token opens, or why not: unknown (404), revoked or expired (410). */
export async function shareByToken(token: unknown, now = Date.now()): Promise<{ share: ShareLean } | { status: 404 | 410; message: string }> {
  if (!looksLikeToken(token)) return { status: 404, message: 'This review link is not valid' };
  const share = await ShareLink.findOne({ tokenHash: hashReviewToken(token) }).lean<ShareLean>();
  if (!share) return { status: 404, message: 'This review link is not valid' };
  const state = linkState(share, now);
  if (state === 'revoked') return { status: 410, message: 'This review link was turned off by its owner' };
  if (state === 'expired') return { status: 410, message: 'This review link has expired' };
  // What it shows is in the Trash (services/trash/links.ts): closed until it is restored.
  if (share.suspendedAt) return { status: 410, message: 'What was shared here is no longer available' };
  // Taken down by staff, or the owner's account is suspended (services/trust/holds.ts).
  const takedown = await trashedAny(share.recordingId, share.editId) ? { at: new Date() } : null;
  const hold = await holdOf({ ownerId: share.ownerId, takedown });
  if (hold) return hold;
  return { share };
}

/** The stream a link shows. */
export async function targetOfShare(s: ShareLean): Promise<Target | null> {
  const t = s.kind === 'take' ? await takeTarget(String(s.recordingId)) : await exportTarget(String(s.exportId));
  return t && t.ownerId === String(s.ownerId) ? t : null;
}

/** Counts an opening; a signed-in person with a real account becomes a member (can be mentioned and notified). */
export async function recordOpen(s: ShareLean, userId: string | null): Promise<void> {
  await ShareLink.updateOne({ _id: s._id }, { $inc: { opens: 1 }, $set: { lastOpenedAt: new Date() } });
  if (!userId || userId === String(s.ownerId) || (s.members ?? []).some((m) => String(m.userId) === userId) || (s.members ?? []).length >= MAX_MEMBERS) return;
  const user = await User.findById(userId).select('name provider').lean<{ name?: string; provider?: string }>();
  if (!user || user.provider === 'guest') return;
  await ShareLink.updateOne({ _id: s._id, 'members.userId': { $ne: new mongoose.Types.ObjectId(userId) } }, { $push: { members: { userId, name: user.name ?? '', at: new Date() } } });
}
