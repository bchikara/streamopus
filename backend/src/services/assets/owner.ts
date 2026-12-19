import type { Request } from 'express';
import mongoose from 'mongoose';

/**
 * Who owns an asset library. Today it is the signed-in person; team workspaces may move ownership to a
 * workspace later. Everything in services/assets/ and the asset controller reads and writes through these
 * three helpers only, so that change is made here and nowhere else.
 */

export interface AssetOwner {
  /** The account whose library this is. */
  userId: mongoose.Types.ObjectId;
}

/** The owner for a request, or null when the caller is not signed in. */
export function assetOwnerOf(req: Request): AssetOwner | null {
  const id = req.user?.userId;
  return id && mongoose.Types.ObjectId.isValid(id) ? { userId: new mongoose.Types.ObjectId(id) } : null;
}

/** The owner of a known account id (used where an upload is registered outside the asset routes). */
export function assetOwnerFor(userId: unknown): AssetOwner | null {
  return typeof userId === 'string' && mongoose.Types.ObjectId.isValid(userId) ? { userId: new mongoose.Types.ObjectId(userId) } : null;
}

/** The query filter (and the fields of a new row) that scope a library to its owner. */
export const ownerScope = (o: AssetOwner): { userId: mongoose.Types.ObjectId } => ({ userId: o.userId });

/** A stable key per owner, for caches. */
export const ownerKey = (o: AssetOwner): string => `u:${String(o.userId)}`;
