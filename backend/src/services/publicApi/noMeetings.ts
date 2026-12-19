import mongoose from 'mongoose';
import { Export, Recording } from '../../models/Project';
import Session from '../../models/Session';
import { Clip } from '../../models/Clip';

/**
 * Team meetings (sessions of kind 'meeting') are not part of the public API
 * or its webhooks: their recordings, files, transcripts, clips and the posts
 * made from them have their own privacy rules (meetingReader, the workspace
 * meeting policy, opt-outs, "don't remember me", retention) that an API key
 * does not go through. This is the one place that decides what counts as
 * meeting content; every /api/v1 read and every webhook event asks it.
 */

type Id = mongoose.Types.ObjectId;
type Query = Record<string, unknown>;

/** A session filter that leaves meetings out. */
export const NOT_MEETING_SESSION: Query = { kind: { $ne: 'meeting' } };

/** The ids of the takes in these shows that were made in a meeting session. */
export async function meetingTakesIn(showIds: Id[]): Promise<Id[]> {
  if (!showIds.length) return [];
  const sessionIds = (await Recording.find({ projectId: { $in: showIds }, sessionId: { $exists: true, $ne: null } }).distinct('sessionId')) as Id[];
  if (!sessionIds.length) return [];
  const meetings = (await Session.find({ _id: { $in: sessionIds }, kind: 'meeting' }).distinct('_id')) as Id[];
  if (!meetings.length) return [];
  return (await Recording.find({ projectId: { $in: showIds }, sessionId: { $in: meetings } }).distinct('_id')) as Id[];
}

/** What the API may show of a workspace: its shows, minus the takes made in meetings. */
export interface ContentScope { shows: Id[]; meetingTakes: Id[] }

/** Filters for each kind of content inside a scope. */
export const takesWhere = (s: ContentScope): Query => ({ projectId: { $in: s.shows }, _id: { $nin: s.meetingTakes } });
export const clipsWhere = (s: ContentScope): Query => ({ projectId: { $in: s.shows }, recordingId: { $nin: s.meetingTakes } });

/**
 * Posts of the workspace not made from meeting content: by the post's take,
 * and (for older posts without one) by its clip or export.
 */
export async function postsWhere(s: ContentScope): Promise<Query> {
  if (!s.meetingTakes.length) return {};
  const take = { $in: s.meetingTakes };
  const [clips, exports] = await Promise.all([Clip.find({ recordingId: take }).distinct('_id'), Export.find({ recordingId: take }).distinct('_id')]);
  return { recordingId: { $nin: s.meetingTakes }, 'source.id': { $nin: [...clips, ...exports] as Id[] } };
}

const asId = (v: unknown): Id | null => (v && mongoose.Types.ObjectId.isValid(String(v)) ? new mongoose.Types.ObjectId(String(v)) : null);

/** Was this take made in a meeting session? Unknown ids are not meeting takes (the callers 404 them anyway). */
export async function isMeetingTake(recordingId: unknown): Promise<boolean> {
  const id = asId(recordingId);
  if (!id) return false;
  const rec = await Recording.findById(id).select('sessionId').lean<{ sessionId?: Id | null }>();
  if (!rec?.sessionId) return false;
  return Boolean(await Session.exists({ _id: rec.sessionId, kind: 'meeting' }));
}

/** Is this post (its take, or its clip or export) meeting content? */
export async function isMeetingPost(post: { recordingId?: unknown; source?: { kind?: string; id?: unknown } }): Promise<boolean> {
  if (post.recordingId) return isMeetingTake(post.recordingId);
  const id = asId(post.source?.id);
  if (!id) return false;
  const row = post.source?.kind === 'export'
    ? await Export.findById(id).select('recordingId').lean<{ recordingId?: Id }>()
    : await Clip.findById(id).select('recordingId').lean<{ recordingId?: Id }>();
  return isMeetingTake(row?.recordingId);
}
