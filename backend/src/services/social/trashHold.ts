import mongoose from 'mongoose';
import { SocialPost, type ISocialPost } from '../../models/SocialPost';
import { Clip } from '../../models/Clip';
import { Export, Project } from '../../models/Project';
import { IN_TRASH } from '../../utils/trashRules';
import { trashedAny } from '../trash/links';
import { logger } from '../../utils/logger';
import { startDelayMs } from './adapters';
import { platforms } from './platformRegistry';

/**
 * Scheduled posts of a recording in the Trash (trust-trash follow-up): they
 * must not go out while the recording is in the Trash. Google Drive and
 * Buffer both pause what depends on a trashed item rather than delete it, so:
 * - trashing a take holds its waiting posts at once (`hold: 'trash'`, status
 *   waiting, a plain line), so Publish shows the hold;
 * - runPost asks `sourceInTrash` before every upload, which also catches
 *   posts of an edit's export trashed on its own and posts made later;
 * - restoring brings them back on their way (their own time, or now when it
 *   has passed), each by a conditional write so two restores queue it once;
 * - delete forever cancels them.
 * A post already uploading or on the platform is left alone: it is out.
 */

type Id = mongoose.Types.ObjectId;
const WAITING = ['scheduled', 'waiting'];
const KEEP_MS = 400 * 86_400_000;
export const TRASH_HOLD_MESSAGE = 'Held: its recording or show is in the Trash. It goes out if you restore it.';

const asId = (v: unknown): Id | null => (v && mongoose.Types.ObjectId.isValid(String(v)) ? new mongoose.Types.ObjectId(String(v)) : null);

/** The take (and edit, for an export) a post's video comes from. */
async function sourceOf(post: Pick<ISocialPost, 'source' | 'recordingId'>): Promise<{ recordingId: Id | null; editId: Id | null }> {
  if (post.source.kind === 'export') {
    const e = await Export.findById(post.source.id).select('recordingId editId').lean<{ recordingId?: Id; editId?: Id } | null>();
    return { recordingId: e?.recordingId ?? asId(post.recordingId), editId: e?.editId ?? null };
  }
  if (post.recordingId) return { recordingId: post.recordingId, editId: null };
  const c = await Clip.findById(post.source.id).select('recordingId').lean<{ recordingId?: Id } | null>();
  return { recordingId: c?.recordingId ?? null, editId: null };
}

/** True when the post's take, the edit its export came from, or its show is in the Trash. */
export async function sourceInTrash(post: Pick<ISocialPost, 'source' | 'recordingId'> & { projectId?: unknown }): Promise<boolean> {
  const pid = asId(post.projectId);
  if (pid && await Project.exists({ _id: pid, ...IN_TRASH })) return true;
  const src = await sourceOf(post);
  return trashedAny(src.recordingId, src.editId);
}

/** Trashing a show (agent-soft-delete): every waiting post of it is held, like a trashed take's. */
export async function holdPostsOfShow(projectId: unknown): Promise<number> {
  const pid = asId(projectId);
  if (!pid) return 0;
  const r = await SocialPost.updateMany({ projectId: pid, status: { $in: WAITING }, hold: { $exists: false } }, { $set: { status: 'waiting', hold: 'trash', error: TRASH_HOLD_MESSAGE } });
  return r.modifiedCount;
}

/** Delete forever of a show: its posts that never went out are cancelled. */
export async function cancelPostsOfShow(projectId: unknown): Promise<number> {
  const pid = asId(projectId);
  if (!pid) return 0;
  const r = await SocialPost.updateMany(
    { projectId: pid, status: { $in: WAITING } },
    { $set: { status: 'cancelled', error: 'Cancelled: its show was deleted forever.', purgeAt: new Date(Date.now() + KEEP_MS) }, $unset: { hold: 1, nextTryAt: 1 } },
  );
  return r.modifiedCount;
}

/** Holds one waiting post (runPost, before upload). Returns null: the queue turn ends. */
export async function holdForTrash(post: ISocialPost): Promise<null> {
  await SocialPost.updateOne({ _id: post._id, status: { $in: WAITING } }, { $set: { status: 'waiting', hold: 'trash', error: TRASH_HOLD_MESSAGE } });
  return null;
}

/** The posts of one take: by their stored take, or (older rows) through the take's clips. */
async function postsOfTake(recordingId: Id): Promise<Record<string, unknown>> {
  const clips = await Clip.find({ recordingId }).distinct('_id') as Id[];
  return { $or: [{ recordingId }, { 'source.kind': 'clip', 'source.id': { $in: clips } }] };
}

/** Trashing a take: its waiting posts are held now, so Publish says so before their time comes. */
export async function holdPostsOfTake(recordingId: unknown): Promise<number> {
  const rid = asId(recordingId);
  if (!rid) return 0;
  const r = await SocialPost.updateMany({ ...(await postsOfTake(rid)), status: { $in: WAITING }, hold: { $exists: false } }, { $set: { status: 'waiting', hold: 'trash', error: TRASH_HOLD_MESSAGE } });
  if (r.modifiedCount) logger.info('Posts held while their take is in the Trash', { recordingId: String(rid), held: r.modifiedCount });
  return r.modifiedCount;
}

/** Restoring a take or an edit: posts of the show held for the Trash go again when their source is back. */
export async function releaseTrashHolds(projectId: unknown): Promise<number> {
  const pid = asId(projectId);
  if (!pid) return 0;
  const held = await SocialPost.find({ projectId: pid, hold: 'trash', status: { $in: WAITING } });
  let released = 0;
  for (const post of held) {
    if (await sourceInTrash(post)) continue;
    const future = post.scheduledAt && post.scheduledAt.getTime() > Date.now();
    const taken = await SocialPost.findOneAndUpdate(
      { _id: post._id, hold: 'trash', status: { $in: WAITING } },
      { $set: { status: future ? 'scheduled' : 'waiting' }, $unset: { hold: 1, error: 1 } },
      { new: true },
    );
    if (!taken) continue;
    const { enqueuePost } = await import('../../queues/socialPublishQueue');
    await enqueuePost(String(taken._id), startDelayMs(taken, platforms.get(taken.platform))).catch((e: Error) => logger.warn('Held post not queued again', { postId: String(taken._id), error: e.message }));
    released++;
  }
  if (released) logger.info('Posts released after a restore from the Trash', { projectId: String(pid), released });
  return released;
}

/** Delete forever: the take's posts that never went out are cancelled (kept in the list as cancelled). */
export async function cancelPostsOfTake(recordingId: unknown): Promise<number> {
  const rid = asId(recordingId);
  if (!rid) return 0;
  const r = await SocialPost.updateMany(
    { ...(await postsOfTake(rid)), status: { $in: WAITING } },
    { $set: { status: 'cancelled', error: 'Cancelled: its recording was deleted forever.', purgeAt: new Date(Date.now() + KEEP_MS) }, $unset: { hold: 1, nextTryAt: 1 } },
  );
  return r.modifiedCount;
}

/** Delete forever of an edit: posts of its exports that never went out are cancelled. */
export async function cancelPostsOfEdit(editId: unknown): Promise<number> {
  const eid = asId(editId);
  if (!eid) return 0;
  const exports = await Export.find({ editId: eid }).distinct('_id') as Id[];
  if (!exports.length) return 0;
  const r = await SocialPost.updateMany(
    { 'source.kind': 'export', 'source.id': { $in: exports }, status: { $in: WAITING } },
    { $set: { status: 'cancelled', error: 'Cancelled: its edit was deleted forever.', purgeAt: new Date(Date.now() + KEEP_MS) }, $unset: { hold: 1, nextTryAt: 1 } },
  );
  return r.modifiedCount;
}
