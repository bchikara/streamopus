import mongoose from 'mongoose';
import { Edit, Project, Recording } from '../../models/Project';
import { PodcastEpisode } from '../../models/Podcast';
import { purgeExports } from '../export/exportStore';
import { ownCover } from '../thumbnails/coverKey';
import { deleteObject } from '../r2Service';
import { deleteVersions } from '../editVersions';
import { purgeReviewOf } from '../review/reviewCleanup';
import { removeRecording } from '../recordingDelete';
import { purgeRecordingData } from '../recordingPurge';
import { deleteEpisode } from '../podcast/podcastStore';
import type { EpisodeRow } from '../podcast/access';
import { IN_TRASH, purgeCutoff } from '../../utils/trashRules';
import { logger } from '../../utils/logger';
import { cancelPostsOfEdit, cancelPostsOfTake } from '../social/trashHold';
import { dueIds, purgeMeeting, purgeMemory, purgePost, purgeSession, purgeShow, type SoftKind } from './softPurge';

/**
 * Deleting forever: the purges that ran on delete before the Trash existed,
 * now run from the Trash ("Delete forever", "Empty Trash") and by the trash
 * queue TRASH_DAYS after an item went in (queues/trashQueue.ts). Only rows in
 * the Trash are purged here; account deletion purges everything directly.
 */

type Id = mongoose.Types.ObjectId;
const asId = (v: unknown): Id => new mongoose.Types.ObjectId(String(v));

/** Purges a take in the Trash with its edits, exports, transcript and stored files. False when it is not in the Trash. */
export async function purgeTake(recordingId: unknown): Promise<boolean> {
  const recording = await Recording.findOne({ _id: asId(recordingId), ...IN_TRASH });
  if (!recording) return false;
  // Before the clips go: its posts that never went out are cancelled (social/trashHold.ts).
  await cancelPostsOfTake(recording._id);
  const project = await Project.findById(recording.projectId);
  if (project) {
    await removeRecording(recording, project);
  } else {
    await purgeRecordingData(recording);
    await recording.deleteOne();
  }
  return true;
}

/** Everything an edit owns goes with it: exports (stopped when rendering, files removed), versions, review comments and links. */
export async function purgeEditRows(editId: Id): Promise<void> {
  await purgeExports({ editId });
  // The edit's own cover from the thumbnail designer.
  const cover = ownCover((await Edit.findById(editId).select('thumbnail').lean<{ thumbnail?: string }>())?.thumbnail);
  if (cover && !(await deleteObject(cover))) logger.warn('Edit cover not deleted', { key: cover });
  await deleteVersions({ editId });
  await purgeReviewOf({ editId });
  await Edit.deleteOne({ _id: editId });
  await Project.updateMany({ edits: editId }, { $pull: { edits: editId } });
}

/** Purges an edit in the Trash. False when it is not in the Trash. */
export async function purgeEdit(editId: unknown): Promise<boolean> {
  const row = await Edit.findOne({ _id: asId(editId), ...IN_TRASH }).select('_id').lean<{ _id: Id } | null>();
  if (!row) return false;
  await cancelPostsOfEdit(row._id);
  await purgeEditRows(row._id);
  return true;
}

/** Purges a podcast episode in the Trash with its stored files and download counts. */
export async function purgeEpisode(episodeId: unknown): Promise<boolean> {
  const row = await PodcastEpisode.findOne({ _id: asId(episodeId), ...IN_TRASH }).lean<EpisodeRow | null>();
  if (!row) return false;
  await deleteEpisode(row);
  return true;
}

export interface SweepResult { takes: number; edits: number; episodes: number; shows: number; sessions: number; posts: number; meetings: number; memory: number; failed: number }

const SWEEP_BATCH = 100;
const ids = (rows: Array<{ _id: Id }>): Id[] => rows.map((r) => r._id);

async function each(ids: Id[], purge: (id: Id) => Promise<boolean>, what: string): Promise<{ done: number; failed: number }> {
  let done = 0; let failed = 0;
  for (const id of ids) {
    try {
      if (await purge(id)) done++;
    } catch (error) {
      failed++;
      logger.error(`Trash purge of a ${what} failed`, { id: String(id), error: (error as Error).message });
    }
  }
  return { done, failed };
}

/**
 * One pass of the trash queue: purges up to SWEEP_BATCH takes, edits and
 * episodes that went into the Trash more than TRASH_DAYS before `now`. Takes
 * go first, so edits that went with a take are purged with it. `now` is the
 * time hook the checks and the dev route use to stand in for 30 days.
 */
export async function purgeExpired(now = Date.now()): Promise<SweepResult> {
  const cutoff = purgeCutoff(now);
  const due = { deletedAt: { $type: 'date', $lt: cutoff } };
  const takeIds = ids(await Recording.find(due).sort({ deletedAt: 1 }).limit(SWEEP_BATCH).select('_id').lean<Array<{ _id: Id }>>());
  const takes = await each(takeIds, purgeTake, 'take');
  const editIds = ids(await Edit.find(due).sort({ deletedAt: 1 }).limit(SWEEP_BATCH).select('_id').lean<Array<{ _id: Id }>>());
  const edits = await each(editIds, purgeEdit, 'edit');
  const episodeIds = ids(await PodcastEpisode.find(due).sort({ deletedAt: 1 }).limit(SWEEP_BATCH).select('_id').lean<Array<{ _id: Id }>>());
  const episodes = await each(episodeIds, purgeEpisode, 'podcast episode');
  // Soft-deleted kinds (agent-soft-delete): meetings before memory, so memory that went with a meeting goes with it.
  const soft = async (kind: SoftKind, purge: (id: Id) => Promise<boolean>) => each(await dueIds(kind, cutoff, SWEEP_BATCH), purge, kind);
  const shows = await soft('show', purgeShow);
  const sessions = await soft('session', purgeSession);
  const posts = await soft('post', purgePost);
  const meetings = await soft('meeting', purgeMeeting);
  const memory = await soft('memory', purgeMemory);
  const result: SweepResult = {
    takes: takes.done, edits: edits.done, episodes: episodes.done, shows: shows.done, sessions: sessions.done, posts: posts.done, meetings: meetings.done, memory: memory.done,
    failed: [takes, edits, episodes, shows, sessions, posts, meetings, memory].reduce((n, v) => n + v.failed, 0),
  };
  if (Object.values(result).some((n) => n > 0)) logger.info('Trash: expired items deleted forever', { ...result });
  return result;
}
