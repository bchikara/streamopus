import mongoose from 'mongoose';
import { cancelShowSessions } from './showSessions';
import { Project } from '../../models/Project';
import Session, { type ISession } from '../../models/Session';
import Meeting from '../../models/Meeting';
import MeetingMemory from '../../models/MeetingMemory';
import { SocialPost } from '../../models/SocialPost';
import { DocVersion } from '../../models/DocVersion';
import { WITH_TRASHED } from '../../models/trash';
import { IN_TRASH } from '../../utils/trashRules';
import { deleteProjectWithContents } from '../recordingPurge';
import { purgeSessionData } from '../sessionPurge';
import { afterBookingDeleted } from '../bookingChanges';
import { deleteMeetingData } from '../meetingPolicyAdmin';
import { deleteMetricsOf } from '../social/metrics/cleanup';
import { cancelPostsOfShow } from '../social/trashHold';

/**
 * Delete forever for shows, sessions, posts, meetings and memory items
 * (agent-soft-delete): the purges that ran on delete before they had a
 * Trash, now run from the Trash and by the trash queue 30 days after. Only
 * rows in the Trash are purged here. A session's guests get their calendar
 * cancellation only now: while it waits in the Trash it may still come back.
 */

type Id = mongoose.Types.ObjectId;
const asId = (v: unknown): Id => new mongoose.Types.ObjectId(String(v));

export async function purgeShow(projectId: unknown): Promise<boolean> {
  const row = await Project.findOne({ _id: asId(projectId), ...IN_TRASH }).select('userId').lean<{ _id: Id; userId: Id } | null>();
  if (!row) return false;
  await cancelPostsOfShow(row._id);
  await cancelShowSessions(row._id);
  return deleteProjectWithContents(String(row._id), String(row.userId));
}

export async function purgeSession(sessionId: unknown): Promise<boolean> {
  const session = await Session.findOne({ _id: asId(sessionId), ...IN_TRASH }) as ISession | null;
  if (!session) return false;
  await Session.deleteOne({ _id: session._id });
  // Chat, participant rows, markers, scripts, polls, boards, meeting notes, webinar and stream reports go with it.
  await purgeSessionData([session._id as Id]);
  afterBookingDeleted(session);
  return true;
}

export async function purgePost(postId: unknown): Promise<boolean> {
  const row = await SocialPost.findOne({ _id: asId(postId), ...IN_TRASH }).select('_id').lean<{ _id: Id } | null>();
  if (!row) return false;
  await SocialPost.deleteOne({ _id: row._id });
  await deleteMetricsOf({ postIds: [row._id] });
  await DocVersion.deleteMany({ kind: 'post', docId: row._id });
  return true;
}

export async function purgeMeeting(meetingId: unknown): Promise<boolean> {
  const row = await Meeting.findOne({ _id: asId(meetingId), ...IN_TRASH }).select('_id').lean<{ _id: Id } | null>();
  if (!row) return false;
  // Everyone's memory of it, the questions, agent actions and their log lines go too; what was made in Linear or Slack stays there.
  await deleteMeetingData([row._id]);
  return true;
}

/** A memory item from a meeting keeps only its key (no words), so rebuilding the meeting does not bring it back; a note goes. */
export async function purgeMemory(itemId: unknown): Promise<boolean> {
  const row = await MeetingMemory.findOne({ _id: asId(itemId), ...IN_TRASH }).select('meetingId key').lean<{ _id: Id; meetingId?: Id; key?: string } | null>();
  if (!row) return false;
  if (row.meetingId && row.key) {
    await MeetingMemory.updateOne({ _id: row._id }, {
      $set: { forgotten: true, text: '', about: [], deletedAt: null },
      $unset: { owner: 1, ownerUserId: 1, due: 1, done: 1, lineId: 1, startMs: 1, meetingName: 1, series: 1, deletedBy: 1, trashedWith: 1 },
    });
  } else {
    await MeetingMemory.deleteOne({ _id: row._id });
  }
  return true;
}

const SOFT_MODELS = { show: Project, session: Session, post: SocialPost, meeting: Meeting, memory: MeetingMemory };
export type SoftKind = keyof typeof SOFT_MODELS;

/** Rows of a soft-deleted model due for purging, oldest first; memory that went with its meeting and sessions paused with their show go with them. */
export async function dueIds(kind: SoftKind, cutoff: Date, limit: number): Promise<Id[]> {
  const model = SOFT_MODELS[kind] as unknown as mongoose.Model<{ _id: Id }>;
  const filter: Record<string, unknown> = { deletedAt: { $type: 'date', $lt: cutoff }, ...(kind === 'memory' || kind === 'session' ? { trashedWith: { $exists: false } } : {}) };
  const rows = await model.find(filter).setOptions(WITH_TRASHED).sort({ deletedAt: 1 }).limit(limit).select('_id').lean<Array<{ _id: Id }>>();
  return rows.map((r) => r._id);
}
