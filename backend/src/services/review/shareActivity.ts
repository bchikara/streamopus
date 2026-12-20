import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { env } from '../../config/env';
import { ACTIVITY_DAYS, MAX_ROWS, ShareActivity, type ShareActivityKind } from '../../models/ShareActivity';
import { cleanReviewerName } from '../../utils/reviewToken';
import { logger } from '../../utils/logger';
import type { Actor } from './access';

/**
 * Per-link activity (tracker collab-share-activity; model models/ShareActivity.ts).
 * `recordShareActivity` never throws and callers do not await it. The owner's
 * own visits are not recorded. Repeats by one visitor within SLOT_MS fold
 * into one row (unique index), so a reload or a re-play is not a new line.
 */

export const SLOT_MS = 30 * 60 * 1000;
const DAY_MS = 86_400_000;

interface Link { _id: unknown; ownerId: unknown }

/** Stable per visitor and link, and unreadable: the reviewer's key hash, or an HMAC of the account id. */
function whoOf(actor: Actor, shareId: string): string | null {
  if (actor.kind === 'owner') return null;
  if (actor.kind === 'reviewer') return actor.reviewerId ? `r:${actor.reviewerId.slice(0, 40)}` : null;
  return `u:${crypto.createHmac('sha256', env.JWT_SECRET).update(`share-activity:${shareId}:${actor.userId}`).digest('hex').slice(0, 40)}`;
}

export async function recordShareActivity(link: Link, actor: Actor, kind: ShareActivityKind, name: unknown, now = Date.now()): Promise<void> {
  try {
    const shareId = String(link._id);
    const who = whoOf(actor, shareId);
    if (!who) return;
    const slot = Math.floor(now / SLOT_MS);
    const at = new Date(now);
    const res = await ShareActivity.updateOne(
      { shareId: link._id, who, kind, slot },
      { $setOnInsert: { ownerId: link.ownerId, name: cleanReviewerName(name) ?? '', signedIn: actor.kind === 'member', at, purgeAt: new Date(now + ACTIVITY_DAYS * DAY_MS) } },
      { upsert: true },
    );
    if (res.upsertedCount) await trim(link._id);
  } catch (error) {
    if ((error as { code?: number }).code === 11000) return;
    logger.warn('Share activity not recorded', { error: (error as Error).message });
  }
}

/** Keeps the newest MAX_ROWS rows of a link. */
async function trim(shareId: unknown): Promise<void> {
  const old = await ShareActivity.find({ shareId }).sort({ at: -1 }).skip(MAX_ROWS).select('_id').limit(1000).lean<Array<{ _id: mongoose.Types.ObjectId }>>();
  if (old.length) await ShareActivity.deleteMany({ _id: { $in: old.map((r) => r._id) } });
}

export interface ActivityView { kind: ShareActivityKind; name: string; signedIn: boolean; at: string }

/** The owner's view of a link's activity, newest first. No `who`: it only groups repeats. */
export async function activityOf(shareId: unknown, limit = 100): Promise<ActivityView[]> {
  const rows = await ShareActivity.find({ shareId }).sort({ at: -1 }).limit(Math.min(200, limit))
    .select('kind name signedIn at').lean<Array<{ kind: ShareActivityKind; name?: string; signedIn?: boolean; at: Date }>>();
  return rows.map((r) => ({ kind: r.kind, name: r.name || '', signedIn: r.signedIn === true, at: r.at.toISOString() }));
}

/** Gone with the links they belong to (reviewCleanup.ts). */
export async function dropActivityOf(filter: { shareIds: unknown[] } | { ownerId: unknown }): Promise<void> {
  await ShareActivity.deleteMany('ownerId' in filter ? { ownerId: filter.ownerId } : { shareId: { $in: filter.shareIds } });
}
