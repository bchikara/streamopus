import mongoose from 'mongoose';
import User from '../../models/User';
import Webinar from '../../models/Webinar';
import { REMOVED } from '../../utils/trustRules';

/**
 * Whether a public surface must hold something back: content taken down by
 * staff, or anything belonging to a suspended account. Public resolvers
 * (webinar watch and registration pages, replay, review links, the podcast
 * feed and its files) ask here and answer 410 with the words in REMOVED.
 * A suspended owner is looked up per request (indexed, partial); the answer
 * is cached for a few seconds so a burst of feed or file requests costs one.
 */

const TTL_MS = 5_000;
const cache = new Map<string, { suspended: boolean; at: number }>();

export async function ownerSuspended(userId: unknown): Promise<boolean> {
  const id = userId === null || userId === undefined ? '' : String(userId);
  if (!mongoose.Types.ObjectId.isValid(id)) return false;
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.suspended;
  const suspended = Boolean(await User.exists({ _id: id, 'suspension.at': { $type: 'date' } }));
  if (cache.size > 10_000) cache.clear();
  cache.set(id, { suspended, at: Date.now() });
  return suspended;
}

/** Suspend and unsuspend take effect at once on this server (other servers within TTL_MS). */
export function forgetSuspension(userId: string): void {
  cache.delete(userId);
}

export type Hold = { status: 410; message: string } | null;

/** The hold on a public item: taken down, or its owner suspended. */
export async function holdOf(item: { ownerId: unknown; takedown?: { at?: Date | null } | null }): Promise<Hold> {
  if (item.takedown?.at) return { status: 410, message: REMOVED.takedown };
  if (await ownerSuspended(item.ownerId)) return { status: 410, message: REMOVED.suspended };
  return null;
}

/** The hold on a webinar by id (certificates, paid checkout): taken down, or its host suspended. */
export async function webinarHold(webinarId: unknown): Promise<Hold> {
  if (!webinarId || !mongoose.Types.ObjectId.isValid(String(webinarId))) return null;
  const w = await Webinar.findById(webinarId).select('userId takedown').lean<{ userId: unknown; takedown?: { at?: Date | null } | null }>();
  return w ? holdOf({ ownerId: w.userId, takedown: w.takedown }) : null;
}

/** The same by the registration page's public id. */
export async function webinarHoldByPublicId(publicId: string): Promise<Hold> {
  const w = await Webinar.findOne({ publicId }).select('userId takedown').lean<{ userId: unknown; takedown?: { at?: Date | null } | null }>();
  return w ? holdOf({ ownerId: w.userId, takedown: w.takedown }) : null;
}
