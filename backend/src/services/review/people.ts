import mongoose from 'mongoose';
import User from '../../models/User';
import { ShareLink } from '../../models/ShareLink';
import type { Mentionable } from '../../utils/mentions';
import type { Target } from './targets';

/**
 * The people who have access to a comment stream and can be @mentioned: the
 * owner, and every signed-in person (a real account, not a name-only guest)
 * who opened one of its open review links. Reviewers without an account
 * cannot be mentioned: Cue has no way to reach them.
 */

type Id = mongoose.Types.ObjectId;

export interface Person extends Mentionable { owner?: boolean }

/** The links whose members can see this stream: the take's links, or the links of the edit's exports. */
export function linksFilter(t: Pick<Target, 'stream' | 'recordingId' | 'streamId' | 'ownerId'>): Record<string, unknown> {
  if (t.stream === 'take') return { kind: 'take', recordingId: t.recordingId };
  if (t.stream === 'edit') return { kind: 'export', editId: t.streamId };
  return { kind: 'export', exportId: t.streamId };
}

export async function peopleFor(t: Target): Promise<Person[]> {
  const owner = await User.findById(t.ownerId).select('name').lean<{ _id: Id; name?: string }>();
  const links = await ShareLink.find({ ...linksFilter(t), ownerId: t.ownerId, revokedAt: { $exists: false } })
    .select('members expiresAt').lean<Array<{ members?: Array<{ userId: Id; name?: string }>; expiresAt?: Date }>>();
  const now = Date.now();
  const memberIds = links.filter((l) => !l.expiresAt || l.expiresAt.getTime() > now).flatMap((l) => (l.members ?? []).map((m) => String(m.userId)));
  const ids = [...new Set(memberIds)].filter((id) => id !== t.ownerId);
  const users = ids.length ? await User.find({ _id: { $in: ids }, provider: { $ne: 'guest' } }).select('name').lean<Array<{ _id: Id; name?: string }>>() : [];
  return [
    ...(owner ? [{ id: String(owner._id), name: owner.name || 'Owner', owner: true }] : []),
    ...users.filter((u) => u.name).map((u) => ({ id: String(u._id), name: u.name as string })),
  ];
}

/** A link of this stream the person holds (for the link in their notification), or null. */
export async function linkOfMember(t: Target, userId: string): Promise<{ sealed: string } | null> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return null;
  return ShareLink.findOne({ ...linksFilter(t), 'members.userId': new mongoose.Types.ObjectId(userId), revokedAt: { $exists: false } })
    .sort({ createdAt: -1 }).select('sealed').lean<{ sealed: string }>();
}
