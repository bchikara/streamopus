import mongoose from 'mongoose';
import { ShowGuest, type GuestRole } from '../../models/ShowGuest';
import User from '../../models/User';
import { normEmail, type WorkspaceRole } from '../../utils/workspaceRoles';

/**
 * The read side of show guests (models/ShowGuest.ts), kept apart from
 * services/access/guests.ts so services/workspaceAccess.ts can ask it
 * without an import cycle.
 */

type Id = mongoose.Types.ObjectId;

/** Rows still in force (no end, or an end ahead; the TTL index removes ended ones soon after). */
export const live = (): Record<string, unknown> => ({ $or: [{ expiresAt: { $exists: false } }, { expiresAt: null }, { expiresAt: { $gt: new Date() } }] });

/** The workspace role a guest acts with on that one show: commenter = viewer (view, comment), editor = editor. */
export const guestWorkspaceRole = (r: GuestRole): WorkspaceRole => (r === 'editor' ? 'editor' : 'viewer');

/**
 * The caller's guest role on this show, or null. A row added by address is
 * claimed the first time that address, verified, opens it.
 */
export async function guestRoleOn(userId: string, projectId: Id): Promise<GuestRole | null> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return null;
  const uid = new mongoose.Types.ObjectId(userId);
  const mine = await ShowGuest.findOne({ projectId, userId: uid, ...live() }).select('role').lean<{ role: GuestRole }>();
  if (mine) return mine.role;
  const user = await User.findById(uid).select('email emailVerified').lean<{ email?: string; emailVerified?: boolean }>();
  if (!user?.email || !user.emailVerified) return null;
  const byMail = await ShowGuest.findOneAndUpdate({ projectId, email: normEmail(user.email), userId: { $exists: false }, ...live() }, { $set: { userId: uid } }, { new: true }).select('role').lean<{ role: GuestRole }>();
  return byMail?.role ?? null;
}

/** Is this person only a guest on the show (not in its workspace)? Used to keep AI features from guests. */
export async function isGuestOnly(userId: string, projectId: unknown): Promise<boolean> {
  if (!projectId || !mongoose.Types.ObjectId.isValid(String(projectId))) return false;
  const { isShowMember } = await import('../workspaceAccess');
  if (await isShowMember(userId, projectId)) return false;
  return (await guestRoleOn(userId, new mongoose.Types.ObjectId(String(projectId)))) !== null;
}

/** Editor guests of a workspace not already members: each takes a seat. */
export async function editorGuestSeats(ws: { _id: unknown; ownerId: unknown; members: Array<{ userId: unknown; role: string }> }): Promise<number> {
  const rows = await ShowGuest.find({ workspaceId: ws._id, role: 'editor', ...live() }).select('email userId').lean<Array<{ email: string; userId?: Id }>>();
  const people = new Set(rows.filter((r) => !(r.userId && (String(ws.ownerId) === String(r.userId) || ws.members.some((m) => String(m.userId) === String(r.userId))))).map((r) => (r.userId ? String(r.userId) : r.email)));
  return people.size;
}

