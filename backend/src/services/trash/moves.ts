import mongoose from 'mongoose';
import { Edit, Project, Recording } from '../../models/Project';
import { Podcast, PodcastEpisode } from '../../models/Podcast';
import { NOT_TRASHED, IN_TRASH, RESTORE_REFUSED } from '../../utils/trashRules';
import { logger } from '../../utils/logger';
import { resumeEditLinks, resumeTakeLinks, suspendLinks } from './links';
import { holdPostsOfTake, releaseTrashHolds } from '../social/trashHold';

/**
 * Moving takes, edits and podcast episodes into and out of the Trash
 * (utils/trashRules.ts). Nothing here deletes a file: a trashed item keeps
 * everything it owns and only leaves the lists. Links come back on restore:
 * - a take leaves its show's `recordings` list and takes its edits with it
 *   (`trashedWith` = the take), and both come back together;
 * - restoring an edit whose take is in the Trash brings the take back first,
 *   since an edit cannot open without it;
 * - an episode leaves the podcast feed (services/podcast/schedule.ts
 *   liveFilter) and returns to it with its status and time unchanged.
 * Writes are conditional on the current trash state, so a double click or two
 * people at once move an item once.
 */

type Id = mongoose.Types.ObjectId;
const asId = (v: unknown): Id => new mongoose.Types.ObjectId(String(v));

export type RestoreResult = { ok: true } | { ok: false; status: 404 | 409; message: string };

/** Why an item of this show cannot come back: the show is in the Trash, or gone. Null when it is there. */
export async function showRefusal(projectId: unknown): Promise<RestoreResult | null> {
  if (await Project.exists({ _id: asId(projectId) })) return null;
  if (await Project.exists({ _id: asId(projectId), ...IN_TRASH })) return { ok: false, status: 409, message: RESTORE_REFUSED.showTrashed };
  return { ok: false, status: 409, message: RESTORE_REFUSED.showGone };
}

/** Puts a take in the Trash with the edits made from it. False when it already was. */
export async function trashTake(recordingId: unknown, actorId: string, now = new Date()): Promise<boolean> {
  const rid = asId(recordingId);
  const rec = await Recording.findOneAndUpdate({ _id: rid, ...NOT_TRASHED }, { $set: { deletedAt: now, deletedBy: asId(actorId) }, $unset: { trashedWith: '' } }, { new: true })
    .select('projectId').lean<{ projectId: Id } | null>();
  if (!rec) return false;
  const edits = await Edit.find({ recordingId: rid, ...NOT_TRASHED }).distinct('_id') as Id[];
  if (edits.length) await Edit.updateMany({ _id: { $in: edits } }, { $set: { deletedAt: now, deletedBy: asId(actorId), trashedWith: rid } });
  await Project.updateOne({ _id: rec.projectId }, { $pull: { recordings: rid, edits: { $in: edits } } });
  // Review links of the take and its exports stop now and come back on restore (links.ts).
  await suspendLinks({ recordingId: rid }, now);
  // Scheduled posts of its clips and exports wait until a restore (social/trashHold.ts).
  await holdPostsOfTake(rid);
  logger.info('Take moved to the Trash', { recordingId: String(rid), edits: edits.length });
  return true;
}

/** Brings a take back from the Trash, with the edits that went with it. */
export async function restoreTake(recordingId: unknown): Promise<RestoreResult> {
  const rid = asId(recordingId);
  const rec = await Recording.findOne({ _id: rid, ...IN_TRASH }).select('projectId').lean<{ projectId: Id } | null>();
  if (!rec) return { ok: false, status: 404, message: RESTORE_REFUSED.gone };
  const noShow = await showRefusal(rec.projectId);
  if (noShow) return noShow;
  const done = await Recording.updateOne({ _id: rid, ...IN_TRASH }, { $set: { deletedAt: null }, $unset: { deletedBy: '', trashedWith: '' } });
  if (!done.modifiedCount) return { ok: false, status: 404, message: RESTORE_REFUSED.gone };
  const edits = await Edit.find({ recordingId: rid, trashedWith: rid, ...IN_TRASH }).distinct('_id') as Id[];
  if (edits.length) await Edit.updateMany({ _id: { $in: edits } }, { $set: { deletedAt: null }, $unset: { deletedBy: '', trashedWith: '' } });
  await Project.updateOne({ _id: rec.projectId }, { $addToSet: { recordings: rid, edits: { $each: edits } } });
  await resumeTakeLinks(rid);
  await releaseTrashHolds(rec.projectId);
  logger.info('Take restored from the Trash', { recordingId: String(rid), edits: edits.length });
  return { ok: true };
}

/** Puts one edit in the Trash. False when it already was. */
export async function trashEdit(editId: unknown, actorId: string, now = new Date()): Promise<boolean> {
  const eid = asId(editId);
  const row = await Edit.findOneAndUpdate({ _id: eid, ...NOT_TRASHED }, { $set: { deletedAt: now, deletedBy: asId(actorId) }, $unset: { trashedWith: '' } }, { new: true })
    .select('projectId').lean<{ projectId: Id } | null>();
  if (!row) return false;
  await Project.updateMany({ edits: eid }, { $pull: { edits: eid } });
  await suspendLinks({ editId: eid }, now);
  return true;
}

/** Brings an edit back; its take first, when the take is in the Trash too. */
export async function restoreEdit(editId: unknown): Promise<RestoreResult> {
  const eid = asId(editId);
  const row = await Edit.findOne({ _id: eid, ...IN_TRASH }).select('projectId recordingId').lean<{ projectId: Id; recordingId: Id } | null>();
  if (!row) return { ok: false, status: 404, message: RESTORE_REFUSED.gone };
  const noShow = await showRefusal(row.projectId);
  if (noShow) return noShow;
  const take = await Recording.findById(row.recordingId).select('deletedAt').lean<{ deletedAt?: Date | null } | null>();
  if (!take) return { ok: false, status: 409, message: 'Its take was deleted forever, so it cannot come back.' };
  if (take.deletedAt) {
    const back = await restoreTake(row.recordingId);
    if (!back.ok) return back;
  }
  await Edit.updateOne({ _id: eid, ...IN_TRASH }, { $set: { deletedAt: null }, $unset: { deletedBy: '', trashedWith: '' } });
  await Project.updateOne({ _id: row.projectId }, { $addToSet: { edits: eid } });
  await resumeEditLinks(eid);
  await releaseTrashHolds(row.projectId);
  return { ok: true };
}

/** Puts a podcast episode in the Trash: it leaves the feed at once. False when it already was. */
export async function trashEpisode(episodeId: unknown, actorId: string, now = new Date()): Promise<boolean> {
  const row = await PodcastEpisode.findOneAndUpdate({ _id: asId(episodeId), ...NOT_TRASHED }, { $set: { deletedAt: now, deletedBy: asId(actorId) } }, { new: true })
    .select('podcastId').lean<{ podcastId: Id } | null>();
  if (!row) return false;
  await Podcast.updateOne({ _id: row.podcastId }, { $set: { updatedAt: now } });
  return true;
}

/** Brings an episode back into its podcast (and the feed, when it was published or its time has come). */
export async function restoreEpisode(episodeId: unknown, now = new Date()): Promise<RestoreResult> {
  const row = await PodcastEpisode.findOne({ _id: asId(episodeId), ...IN_TRASH }).select('podcastId').lean<{ podcastId: Id } | null>();
  if (!row) return { ok: false, status: 404, message: RESTORE_REFUSED.gone };
  if (!(await Podcast.exists({ _id: row.podcastId }))) return { ok: false, status: 409, message: RESTORE_REFUSED.podcastGone };
  await PodcastEpisode.updateOne({ _id: asId(episodeId), ...IN_TRASH }, { $set: { deletedAt: null }, $unset: { deletedBy: '' } });
  await Podcast.updateOne({ _id: row.podcastId }, { $set: { updatedAt: now } });
  return { ok: true };
}
