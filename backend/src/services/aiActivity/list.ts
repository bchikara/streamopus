import mongoose from 'mongoose';
import { Clip } from '../../models/Clip';
import { Project, Recording } from '../../models/Project';
import { PublisherDraft, type IPublisherDraft } from '../../models/PublisherDraft';
import { SocialPost, type ISocialPost } from '../../models/SocialPost';
import { EngageComment, type IEngageComment } from '../../models/EngageComment';
import User from '../../models/User';
import { currentWorkspace, isPersonal } from '../workspaceAccess';
import { can, scopeFilter } from '../../utils/workspaceRoles';
import { EditAssistRun } from '../../models/EditAssistRun';
import { entryOfClips, entryOfDraft, entryOfEditRun, entryOfReply, type ActivityEntry, type ClipGroup, type EditRunRow, type Names } from './entries';

/**
 * Settings > AI activity (ux-ai-trust): every action an AI worker took in
 * the current workspace, newest first, read from the rows each worker
 * already keeps: clips the Clipper proposed (grouped
 * per take), posts the Publisher drafted with what was sent and who approved
 * it, replies the Engager drafted or sent. Any member reads it; the undo
 * offered on each line is only shown to people who may do it (editors and
 * up), and undo.ts checks again. GitHub's audit log and Notion AI's page
 * history are the pattern: one list, actor and action, a link, and undo
 * where the action can still be reversed.
 */

type Id = mongoose.Types.ObjectId;
export type ActivityKind = 'clips' | 'posts' | 'replies' | 'edits';
const PAGE = 50;
const isKind = (v: unknown): v is ActivityKind => v === 'clips' || v === 'posts' || v === 'replies' || v === 'edits';

export interface ActivityPage { entries: ActivityEntry[]; canUndo: boolean; next: string | null }

async function namesOf(ids: Array<Id | undefined>): Promise<Names> {
  const unique = [...new Set(ids.filter(Boolean).map(String))];
  const rows = unique.length ? await User.find({ _id: { $in: unique } }).select('name email').lean<Array<{ _id: Id; name?: string; email?: string }>>() : [];
  return new Map(rows.map((u) => [String(u._id), u.name?.trim() || u.email || 'A teammate']));
}

async function clipGroups(showIds: Id[], before: Date): Promise<ClipGroup[]> {
  if (!showIds.length) return [];
  const groups = await Clip.aggregate<{ _id: Id; n: number; at: Date; top: number; projectId: Id }>([
    { $match: { projectId: { $in: showIds }, direction: { $exists: false }, createdAt: { $lt: before } } },
    { $group: { _id: '$recordingId', n: { $sum: 1 }, at: { $max: '$createdAt' }, top: { $max: '$score' }, projectId: { $first: '$projectId' } } },
    { $sort: { at: -1 } }, { $limit: PAGE },
  ]);
  const takes = await Recording.find({ _id: { $in: groups.map((g) => g._id) } }).select('name deletedAt').lean<Array<{ _id: Id; name?: string; deletedAt?: Date | null }>>();
  const byId = new Map(takes.map((t) => [String(t._id), t]));
  return groups.flatMap((g) => {
    const take = byId.get(String(g._id));
    return take && !take.deletedAt ? [{ recordingId: String(g._id), takeName: take.name || 'a take', count: g.n, top: Math.round(g.top), at: g.at }] : [];
  });
}

/** "Ask the editor" requests something was applied from, in the workspace's shows. */
async function editRuns(showIds: Id[], before: Date): Promise<EditRunRow[]> {
  if (!showIds.length) return [];
  const rows = await EditAssistRun.find({ projectId: { $in: showIds }, appliedAt: { $lt: before } }).sort({ appliedAt: -1 }).limit(PAGE)
    .select('editId editName prompt source proposals applied appliedAt userId').lean<Array<{ _id: Id; editId: Id; editName?: string; prompt: string; source: 'rules' | 'ai'; proposals: unknown[]; applied: Array<{ title: string }>; appliedAt: Date; userId: Id }>>();
  return rows.map((r) => ({ id: String(r._id), editId: String(r.editId), editName: r.editName ?? '', prompt: r.prompt, source: r.source, proposals: r.proposals.length, applied: r.applied, at: r.appliedAt, by: String(r.userId) }));
}

async function drafts(wsId: Id, before: Date): Promise<{ rows: IPublisherDraft[]; posts: Map<string, ISocialPost> }> {
  const rows = await PublisherDraft.find({ workspaceId: wsId, createdAt: { $lt: before } }).sort({ createdAt: -1 }).limit(PAGE);
  const ids = rows.map((d) => d.postId).filter(Boolean);
  const posts = ids.length ? await SocialPost.find({ _id: { $in: ids } }) : [];
  return { rows, posts: new Map(posts.map((p) => [String(p._id), p])) };
}

async function replies(wsId: Id, before: Date): Promise<IEngageComment[]> {
  return EngageComment.find({
    workspaceId: wsId, updatedAt: { $lt: before },
    $or: [{ 'draft.by': { $in: ['ai', 'rules'] } }, { 'reply.by': 'autopilot' }, { 'reply.by': 'person', 'reply.text': { $exists: true } }],
  }).sort({ updatedAt: -1 }).limit(PAGE);
}

/** GET /api/ai-activity?kind=clips|posts|replies&before=<ISO>. */
export async function listAiActivity(userId: string, q: { kind?: unknown; before?: unknown }): Promise<ActivityPage> {
  const { ws, role } = await currentWorkspace(userId);
  const wsId = ws._id as Id;
  const before = typeof q.before === 'string' && !Number.isNaN(Date.parse(q.before)) ? new Date(q.before) : new Date(Date.now() + 60_000);
  const kind = isKind(q.kind) ? q.kind : null;
  const canUndo = can(role, 'edit');
  const showIds = kind && kind !== 'clips' && kind !== 'edits' ? [] : await Project.find(scopeFilter({ _id: wsId, ownerId: ws.ownerId, personal: isPersonal(ws) })).distinct('_id') as Id[];
  const [clipRows, draftRows, replyRows, runRows] = await Promise.all([
    !kind || kind === 'clips' ? clipGroups(showIds, before) : Promise.resolve([]),
    !kind || kind === 'posts' ? drafts(wsId, before) : Promise.resolve({ rows: [], posts: new Map<string, ISocialPost>() }),
    // Comments are shown to editors and up only (engage/inbox.ts inboxScope), so a viewer's log has no replies.
    (!kind || kind === 'replies') && canUndo ? replies(wsId, before) : Promise.resolve([]),
    !kind || kind === 'edits' ? editRuns(showIds, before) : Promise.resolve([]),
  ]);
  const names = await namesOf([
    ...draftRows.rows.map((d) => d.decidedBy), ...[...draftRows.posts.values()].map((p) => p.removedBy),
    ...replyRows.map((r) => r.reply?.userId), ...runRows.map((r) => (r.by ? new mongoose.Types.ObjectId(r.by) : undefined)),
  ]);
  const entries = [
    ...clipRows.map(entryOfClips),
    ...draftRows.rows.map((d) => entryOfDraft(d, d.postId ? draftRows.posts.get(String(d.postId)) : undefined, names, canUndo)),
    ...replyRows.map((r) => entryOfReply(r, names, canUndo)),
    ...runRows.map((r) => entryOfEditRun(r, names)),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, PAGE);
  const full = clipRows.length >= PAGE || draftRows.rows.length >= PAGE || replyRows.length >= PAGE || runRows.length >= PAGE;
  return { entries, canUndo, next: full && entries.length ? entries[entries.length - 1].at : null };
}
