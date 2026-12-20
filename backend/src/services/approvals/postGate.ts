import mongoose from 'mongoose';
import { Approval } from '../../models/Approval';
import { SocialPost, type ISocialPost } from '../../models/SocialPost';
import User from '../../models/User';
import { logger } from '../../utils/logger';
import { can, type WorkspaceRole } from '../../utils/workspaceRoles';
import { APPROVER_ROLES, MAX_APPROVERS } from '../../utils/approvalRules';
import { roleIn } from '../workspaceAccess';
import { recordActivity } from '../activity';
import { approvalTarget, workspaceRules, type WorkspaceRules } from './target';
import { notifyRequested } from './notify';

/**
 * "Approval required before posting" (Workspace.settings.requirePostApproval,
 * Settings > Team; Canva's design approval: nothing publishes until someone
 * with the right approves). The same Approval model as exports, kind 'post':
 * - a post made or changed by an editor, and every autopilot post, waits
 *   (`SocialPost.hold: 'approval'`) with a request to the named approvers,
 *   else to the workspace's owner and admins; any one approval releases it
 *   (anyOne), any "request changes" keeps it held until the post is changed;
 * - a post an owner or admin makes or approves by hand goes as before (they
 *   set the rule), unless it is autopilot's;
 * - runPost asks `postGate` again before every upload, so a post made before
 *   the rule was turned on, or a retried one, is held too;
 * - turning the rule off releases every held post of the workspace.
 */

type Id = mongoose.Types.ObjectId;
const oid = (v: string): Id => new mongoose.Types.ObjectId(v);
export const APPROVAL_HOLD_MESSAGE = 'Waiting for approval. It goes out once an owner, admin or the person asked approves it.';
const WAITING = ['scheduled', 'waiting'];

type PostLike = Pick<ISocialPost, 'workspaceId' | 'userId' | 'publisher' | 'lastEditedBy'> & { _id: unknown };

/** Who the request is from: whoever changed the post last, else whoever made it. */
const makerOf = (post: PostLike): string => String(post.lastEditedBy ?? post.userId);

/**
 * Whether this post needs an approval under the workspace's rule (null rules:
 * the rule is off): every autopilot post, and any post whose maker or last
 * editor (or `actor`, someone retrying it now) is not an owner or admin.
 */
export function needsApproval(ws: WorkspaceRules | null, post: PostLike, actor?: string): boolean {
  if (!ws?.settings?.requirePostApproval) return false;
  if (post.publisher?.auto) return true;
  const people = [String(post.userId), ...(post.lastEditedBy ? [String(post.lastEditedBy)] : []), ...(actor ? [actor] : [])];
  return people.some((id) => !can(roleIn(ws, id), 'members'));
}

export type PostGate = 'go' | 'hold';

/** Approved, and still exactly what was approved (the content hash of the approved round). */
async function approvedAsIs(postId: unknown): Promise<boolean> {
  const t = await approvalTarget('post', String(postId));
  const row = await Approval.findOne({ kind: 'post', targetId: postId }).select('status docHash').lean<{ status: string; docHash?: string }>();
  return Boolean(t && row?.status === 'approved' && row.docHash && row.docHash === t.docHash);
}

/**
 * Right after the worker claimed the post for upload (runPost): the gate ran
 * before the claim, so an edit or a re-render may have landed in between.
 * Under the rule, the claimed post's hash must still be the approved one;
 * if not, it goes back to held with a fresh round and is not uploaded.
 */
export async function claimStillApproved(claimed: ISocialPost): Promise<boolean> {
  const ws = await workspaceRules(claimed.workspaceId);
  if (!needsApproval(ws, claimed)) return true;
  if (await approvedAsIs(claimed._id)) return true;
  await SocialPost.updateOne({ _id: claimed._id, status: 'uploading' }, { $set: { status: 'waiting' }, $inc: { attempts: -1 } });
  await holdForApproval(claimed, ws, [], true);
  return false;
}

/**
 * At send time (and on Try again, with the person retrying as `actor`):
 * approved with the same content goes; anything else is held and asked for.
 * Content changed since the approval starts a fresh round.
 */
export async function postGate(post: ISocialPost, actor?: string): Promise<PostGate> {
  const ws = await workspaceRules(post.workspaceId);
  if (!needsApproval(ws, post, actor)) return 'go';
  if (await approvedAsIs(post._id)) return 'go';
  const row = await Approval.findOne({ kind: 'post', targetId: post._id }).select('status').lean<{ status: string }>();
  await holdForApproval(post, ws, [], row?.status === 'approved');
  return 'hold';
}

/** Members who may be named (Owner, Admin, Editor), never the maker. */
function cleanApprovers(ws: WorkspaceRules, raw: unknown, makerId: string): string[] {
  const ids = Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && mongoose.Types.ObjectId.isValid(v)) : [];
  const ok = (id: string): boolean => id !== makerId && APPROVER_ROLES.includes(roleIn(ws, id) as WorkspaceRole);
  return [...new Set(ids)].filter(ok).slice(0, MAX_APPROVERS);
}

/** Who hears about a request: the named approvers, else owners and admins. */
function askedOf(ws: WorkspaceRules, named: string[], makerId: string): string[] {
  if (named.length) return named;
  const admins = ws.members.filter((m) => m.role === 'admin').map((m) => String(m.userId));
  return [...new Set([String(ws.ownerId), ...admins])].filter((id) => id !== makerId);
}

/**
 * Holds the post and starts a new round (In review), unless one is already
 * running. Each new round clears the decisions of the last one: a changed
 * post needs a fresh approval.
 */
export async function holdForApproval(post: PostLike, ws: WorkspaceRules | null, approvers: unknown, fresh = false): Promise<void> {
  if (!ws) return;
  await SocialPost.updateOne({ _id: post._id, status: { $in: WAITING } }, { $set: { hold: 'approval', status: 'waiting', error: APPROVAL_HOLD_MESSAGE } });
  const t = await approvalTarget('post', String(post._id));
  if (!t) return;
  const makerId = makerOf(post);
  const named = cleanApprovers(ws, approvers, makerId);
  const row = await Approval.findOne({ kind: 'post', targetId: t.id }).lean<{ status: string; round?: number; approvers?: Array<{ userId: Id }> }>();
  if (!fresh && (row?.status === 'in_review' || row?.status === 'changes_requested')) return;
  const keep = !named.length && row ? (row.approvers ?? []).map((a) => String(a.userId)).filter((id) => id !== makerId) : named;
  const round = (row?.round ?? 0) + 1;
  const maker = await User.findById(makerId).select('name').lean<{ name?: string }>();
  const name = post.publisher?.auto ? 'Publisher autopilot' : maker?.name || 'Someone';
  const at = new Date();
  await Approval.updateOne({ kind: 'post', targetId: t.id }, {
    $setOnInsert: { workspaceId: t.workspaceId, projectId: t.projectId, ...(t.recordingId ? { recordingId: t.recordingId } : {}), viaLink: false, links: [] },
    $set: { status: 'in_review', round, anyOne: true, requestedBy: oid(makerId), requestedAt: at, docHash: t.docHash, approvers: keep.map((u) => ({ userId: oid(u), decision: 'pending' })) },
    $unset: { decidedAt: 1 },
    $push: { history: { $each: [{ action: 'requested', by: oid(makerId), name, round, at }], $slice: -100 } },
  }, { upsert: true });
  void notifyRequested(t, round, { id: makerId, name }, askedOf(ws, keep, makerId), '');
  void recordActivity({ actorId: makerId, action: 'approval.requested', target: { kind: 'post', id: t.id, name: t.title }, where: { projectId: t.projectId }, detail: 'before posting' });
}

/** Newly made posts: held at once when the rule applies, so the calendar says why. */
export async function holdNewPosts(posts: PostLike[], approvers: unknown): Promise<string[]> {
  if (!posts.length) return [];
  const ws = await workspaceRules(posts[0].workspaceId);
  const held: string[] = [];
  for (const p of posts) {
    if (!needsApproval(ws, p)) continue;
    try {
      await holdForApproval(p, ws, approvers, true);
      held.push(String(p._id));
    } catch (error) {
      // runPost asks postGate again before the upload, so a post missed here is still held there.
      logger.warn('Post approval hold not started', { postId: String(p._id), error: (error as Error).message });
    }
  }
  return held;
}

/** Approved: the post goes on its way (its own time, or now when that passed). */
export async function releasePost(postId: unknown): Promise<boolean> {
  const taken = await SocialPost.findOneAndUpdate({ _id: postId, hold: 'approval', status: { $in: WAITING } }, { $set: { status: 'scheduled' }, $unset: { hold: 1, error: 1 } }, { new: true });
  if (!taken) return false;
  const [{ enqueuePost }, { startDelayMs }, { platforms }] = await Promise.all([import('../../queues/socialPublishQueue'), import('../social/adapters'), import('../social/platformRegistry')]);
  await enqueuePost(String(taken._id), startDelayMs(taken, platforms.get(taken.platform)));
  return true;
}

/** The rule was turned off: every post held for approval in the workspace goes on. */
export async function releaseWorkspacePosts(workspaceId: unknown): Promise<number> {
  const ids = await SocialPost.find({ workspaceId, hold: 'approval' }).distinct('_id');
  let n = 0;
  for (const id of ids) if (await releasePost(id)) n++;
  return n;
}

/** A post removed or cancelled: its approval goes with it. */
export async function dropPostApprovals(postIds: unknown[]): Promise<void> {
  if (postIds.length) await Approval.deleteMany({ kind: 'post', targetId: { $in: postIds } });
}
