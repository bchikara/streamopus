import mongoose from 'mongoose';
import { pauseShowSessions, resumeShowSessions } from './showSessions';
import { Project } from '../../models/Project';
import Session from '../../models/Session';
import Meeting from '../../models/Meeting';
import MeetingMemory from '../../models/MeetingMemory';
import { SocialPost } from '../../models/SocialPost';
import { IN_TRASH, NOT_TRASHED, RESTORE_REFUSED, TRASHABLE_POST_STATUSES } from '../../utils/trashRules';
import { logger } from '../../utils/logger';
import { resumeShowLinks, suspendShowLinks } from './links';
import { holdPostsOfShow, releaseTrashHolds } from '../social/trashHold';
import { startDelayMs } from '../social/adapters';
import { platforms } from '../social/platformRegistry';
import type { RestoreResult } from './moves';

/**
 * The Trash for shows, sessions, posts that never went out, meetings and
 * single meeting memory items (agent-soft-delete; the takes, edits and
 * episodes are in moves.ts). Reads of these models hide trashed rows by
 * themselves (models/trash.ts withSoftDelete), so what depends on them
 * pauses while they are in the Trash and goes on after a restore:
 * - a show: its review links stop, its waiting posts are held
 *   (social/trashHold.ts) and its upcoming sessions pause (showSessions.ts);
 *   restore brings all of them back;
 * - a session: its invite, webinar and booking reminder ticks no longer see
 *   it; restore lets the next tick pick it up again;
 * - a post: its queue turn is dropped; restore queues it again (at its own
 *   time, or now when that has passed), like a held post released;
 * - a meeting: its action-item reminder jobs are removed and the memory made
 *   from it goes with it (`trashedWith`); restore brings the memory back and
 *   queues the reminders not sent yet.
 * Every write is conditional on the current trash state, so a double click
 * or two people at once move an item once.
 */

type Id = mongoose.Types.ObjectId;
const asId = (v: unknown): Id => new mongoose.Types.ObjectId(String(v));
const gone: RestoreResult = { ok: false, status: 404, message: RESTORE_REFUSED.gone };
const into = (actorId: string, now: Date) => ({ $set: { deletedAt: now, deletedBy: asId(actorId) }, $unset: { trashedWith: '' } });
const outOf = { $set: { deletedAt: null }, $unset: { deletedBy: '', trashedWith: '' } };
const REMINDER_GRACE_MS = 12 * 3600_000;

/** Puts a show in the Trash with everything in it. False when it already was. */
export async function trashShow(projectId: unknown, actorId: string, now = new Date()): Promise<boolean> {
  const pid = asId(projectId);
  const row = await Project.findOneAndUpdate({ _id: pid, ...NOT_TRASHED }, into(actorId, now), { new: true }).select('_id').lean<{ _id: Id } | null>();
  if (!row) return false;
  await suspendShowLinks(pid, now);
  await holdPostsOfShow(pid);
  const paused = await pauseShowSessions(pid, actorId, now);
  logger.info('Show moved to the Trash', { projectId: String(pid), sessionsPaused: paused });
  return true;
}

export async function restoreShow(projectId: unknown): Promise<RestoreResult> {
  const pid = asId(projectId);
  const row = await Project.findOne({ _id: pid, ...IN_TRASH }).select('deletedAt').lean<{ deletedAt: Date } | null>();
  if (!row) return gone;
  const done = await Project.updateOne({ _id: pid, ...IN_TRASH }, outOf);
  if (!done.modifiedCount) return gone;
  await resumeShowLinks(pid, row.deletedAt);
  await releaseTrashHolds(pid);
  await resumeShowSessions(pid);
  return { ok: true };
}

export type TrashRefusal = { ok: false; status: 404 | 409; message: string };

/** Puts a session in the Trash. A session on air cannot go: end it first. */
export async function trashSession(sessionId: unknown, actorId: string, now = new Date()): Promise<true | TrashRefusal> {
  const sid = asId(sessionId);
  const row = await Session.findOneAndUpdate({ _id: sid, ...NOT_TRASHED, status: { $ne: 'active' } }, into(actorId, now), { new: true }).select('_id').lean<{ _id: Id } | null>();
  if (row) return true;
  if (await Session.exists({ _id: sid, status: 'active' })) return { ok: false, status: 409, message: 'This session is live. End it before deleting it.' };
  return { ok: false, status: 404, message: 'Session not found' };
}

export async function restoreSession(sessionId: unknown): Promise<RestoreResult> {
  const row = await Session.findOne({ _id: asId(sessionId), ...IN_TRASH }).select('projectId').lean<{ projectId?: Id } | null>();
  if (!row) return gone;
  // A booking of a show in the Trash stays paused with it (showSessions.ts).
  if (row.projectId && await Project.exists({ _id: row.projectId, ...IN_TRASH })) return { ok: false, status: 409, message: RESTORE_REFUSED.showTrashed };
  const done = await Session.updateOne({ _id: asId(sessionId), ...IN_TRASH }, outOf);
  return done.modifiedCount ? { ok: true } : gone;
}

/** Puts a post that never went out in the Trash and drops its queue turn. False when it is not one. */
export async function trashPost(postId: unknown, actorId: string, now = new Date()): Promise<boolean> {
  const row = await SocialPost.findOneAndUpdate(
    { _id: asId(postId), ...NOT_TRASHED, status: { $in: [...TRASHABLE_POST_STATUSES] } }, into(actorId, now), { new: true },
  ).select('jobSeq').lean<{ jobSeq?: number } | null>();
  if (!row) return false;
  const { dropPostJob } = await import('../../queues/socialPublishQueue');
  await dropPostJob(String(postId), row.jobSeq ?? 0);
  return true;
}

export async function restorePost(postId: unknown): Promise<RestoreResult> {
  const pid = asId(postId);
  const done = await SocialPost.updateOne({ _id: pid, ...IN_TRASH }, outOf);
  if (!done.modifiedCount) return gone;
  const post = await SocialPost.findById(pid);
  if (post && (post.status === 'scheduled' || post.status === 'waiting')) {
    const { enqueuePost } = await import('../../queues/socialPublishQueue');
    await enqueuePost(String(pid), startDelayMs(post, platforms.get(post.platform)));
  }
  return { ok: true };
}

type Reminder = { actionId: string; at: Date; sentAt?: Date };

/** Puts a meeting in the Trash with the memory made from it; its reminders stop. A live meeting cannot go. */
export async function trashMeeting(meetingId: unknown, actorId: string, now = new Date()): Promise<true | TrashRefusal> {
  const mid = asId(meetingId);
  const row = await Meeting.findOneAndUpdate({ _id: mid, ...NOT_TRASHED, status: { $ne: 'live' } }, into(actorId, now), { new: true })
    .select('reminders').lean<{ reminders?: Reminder[] } | null>();
  if (!row) {
    if (await Meeting.exists({ _id: mid, status: 'live' })) return { ok: false, status: 409, message: RESTORE_REFUSED.live };
    return { ok: false, status: 404, message: 'Meeting not found' };
  }
  await MeetingMemory.updateMany({ meetingId: mid, ...NOT_TRASHED }, { $set: { deletedAt: now, deletedBy: asId(actorId), trashedWith: mid } });
  const { unscheduleMeetingReminder } = await import('../../queues/meetingReminderQueue');
  for (const r of (row.reminders ?? []).filter((x) => !x.sentAt)) await unscheduleMeetingReminder(String(mid), r).catch((e: Error) => logger.warn('Meeting reminder not paused', { error: e.message }));
  return true;
}

export async function restoreMeeting(meetingId: unknown, now = Date.now()): Promise<RestoreResult> {
  const mid = asId(meetingId);
  const done = await Meeting.updateOne({ _id: mid, ...IN_TRASH }, outOf);
  if (!done.modifiedCount) return gone;
  await MeetingMemory.updateMany({ trashedWith: mid, ...IN_TRASH }, outOf);
  const m = await Meeting.findById(mid).select('reminders').lean<{ reminders?: Reminder[] } | null>();
  const due = (m?.reminders ?? []).filter((r) => !r.sentAt && new Date(r.at).getTime() >= now - REMINDER_GRACE_MS);
  if (due.length) {
    const { rescheduleMeetingReminder } = await import('../../queues/meetingReminderQueue');
    for (const r of due) await rescheduleMeetingReminder(String(mid), r, now).catch((e: Error) => logger.warn('Meeting reminder not queued again', { error: e.message }));
  }
  return { ok: true };
}

/** Puts one of the caller's own memory items in the Trash. False when it is not theirs or already there. */
export async function trashMemory(userId: string, itemId: unknown, now = new Date()): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(String(itemId))) return false;
  const r = await MeetingMemory.updateOne({ _id: asId(itemId), userId: asId(userId), forgotten: false, ...NOT_TRASHED }, into(userId, now));
  return r.modifiedCount === 1;
}

export async function restoreMemory(itemId: unknown): Promise<RestoreResult> {
  const row = await MeetingMemory.findOne({ _id: asId(itemId), ...IN_TRASH }).select('meetingId').lean<{ meetingId?: Id } | null>();
  if (!row) return gone;
  if (row.meetingId && await Meeting.exists({ _id: row.meetingId, ...IN_TRASH })) return { ok: false, status: 409, message: RESTORE_REFUSED.meetingTrashed };
  const done = await MeetingMemory.updateOne({ _id: asId(itemId), ...IN_TRASH }, outOf);
  return done.modifiedCount ? { ok: true } : gone;
}
