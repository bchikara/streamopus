import mongoose from 'mongoose';
import { EngageComment, EngageLog, EngageSettings, type CommentStatus, type IEngageComment, type IEngageSettings } from '../../models/EngageComment';
import { SocialAccount, type ISocialAccount } from '../../models/SocialAccount';
import { SocialPost } from '../../models/SocialPost';
import { currentWorkspace } from '../workspaceAccess';
import { can } from '../../utils/workspaceRoles';
import { youtubeLink } from '../social/youtubeApi';
import { grants } from '../social/oauth';
import type { SocialPlatform } from '../social/types';
import { AUTOPILOT_DEFAULT_CAP, AUTOPILOT_MAX_CAP, AUTOPILOT_WARNING, autopilotOn } from './autopilot';
import { AUTOPILOT_SAFE } from './classify';

/**
 * The inbox as the app reads it: comments of the caller's current workspace
 * (editors and up: commenter data is not shown to viewers), grouped by what
 * they need, each with the post it is on; per-account Engager settings.
 */

type Id = mongoose.Types.ObjectId;
const oid = (v: unknown): Id | null => (typeof v === 'string' && mongoose.Types.ObjectId.isValid(v) ? new mongoose.Types.ObjectId(v) : null);

export class InboxError extends Error {
  constructor(public status: number, message: string, public code = '') { super(message); }
}

export const FILTERS = ['todo', 'questions', 'praise', 'attention', 'hidden', 'done'] as const;
export type InboxFilter = (typeof FILTERS)[number];
export const isFilter = (v: unknown): v is InboxFilter => typeof v === 'string' && (FILTERS as readonly string[]).includes(v);

/** The Mongo filter for each inbox group. */
export function filterQuery(f: InboxFilter): Record<string, unknown> {
  switch (f) {
    case 'todo': return { status: { $in: ['new', 'sending'] }, category: { $nin: ['negative', 'sensitive'] } };
    case 'questions': return { status: { $in: ['new', 'sending'] }, category: 'question' };
    case 'praise': return { status: { $in: ['new', 'sending'] }, category: 'praise' };
    case 'attention': return { $or: [{ status: 'escalated' }, { status: { $in: ['new', 'sending'] }, category: { $in: ['negative', 'sensitive'] } }] };
    case 'hidden': return { status: 'hidden' };
    default: return { status: { $in: ['sent', 'answered', 'done'] } };
  }
}

/** The workspace the caller acts in, when they may see its comments. */
export async function inboxScope(userId: string): Promise<{ workspaceId: Id; role: string }> {
  const { ws, role } = await currentWorkspace(userId);
  if (!can(role, 'edit')) throw new InboxError(403, 'Comments are shown to editors, admins and owners of this workspace.');
  return { workspaceId: ws._id, role };
}

export interface CommentView {
  id: string; platform: string; accountId: string; accountName: string;
  post: { id: string; title: string; source: string; url?: string } | null;
  author: string; text: string; writtenAt: string; category: string; reason: string; status: CommentStatus;
  draft?: { text: string; by: string }; reply?: { text: string; at?: string; by: string };
  sendError?: string; hiddenOnPlatform: boolean; link?: string;
}

type PostLean = { _id: Id; youtube?: { title?: string }; tiktok?: { caption?: string }; instagram?: { caption?: string }; facebook?: { title?: string; description?: string }; source: { name: string }; url?: string };

export function commentLink(platform: string, videoId: string, commentId: string): string | undefined {
  if (platform === 'youtube') return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&lc=${encodeURIComponent(commentId)}`;
  return undefined;
}

function viewOf(c: IEngageComment, accounts: Map<string, string>, posts: Map<string, PostLean>): CommentView {
  const post = c.postId ? posts.get(String(c.postId)) : undefined;
  return {
    id: String(c._id), platform: c.platform, accountId: String(c.accountId), accountName: accounts.get(String(c.accountId)) ?? 'Disconnected account',
    post: post ? { id: String(post._id), title: post.youtube?.title || (post.tiktok?.caption || post.instagram?.caption || post.facebook?.title || post.facebook?.description)?.slice(0, 80) || post.source.name, source: post.source.name, url: post.url ?? (c.platform === 'youtube' ? youtubeLink(c.remoteVideoId, false) : undefined) } : null,
    author: c.author.handle || 'A viewer', text: c.text, writtenAt: c.writtenAt.toISOString(), category: c.category, reason: c.reason, status: c.status,
    draft: c.draft?.text !== undefined ? { text: c.draft.text, by: c.draft.by } : undefined,
    reply: c.reply?.text ? { text: c.reply.text, at: c.reply.at?.toISOString(), by: c.reply.by } : undefined,
    sendError: c.sendError || undefined, hiddenOnPlatform: Boolean(c.hiddenOnPlatform), link: commentLink(c.platform, c.remoteVideoId, c.externalId),
  };
}

export async function viewsOf(rows: IEngageComment[]): Promise<CommentView[]> {
  const accIds = [...new Set(rows.map((r) => String(r.accountId)))];
  const postIds = [...new Set(rows.map((r) => r.postId).filter(Boolean).map(String))];
  const [accs, posts] = await Promise.all([
    SocialAccount.find({ _id: { $in: accIds } }).select('name').lean<Array<{ _id: Id; name: string }>>(),
    SocialPost.find({ _id: { $in: postIds } }).select('youtube.title tiktok.caption instagram.caption facebook.title facebook.description source url').lean<PostLean[]>(),
  ]);
  const accMap = new Map(accs.map((a) => [String(a._id), a.name]));
  const postMap = new Map(posts.map((p) => [String(p._id), p]));
  return rows.map((r) => viewOf(r, accMap, postMap));
}

export async function listComments(userId: string, q: { filter?: unknown; before?: unknown }): Promise<{ comments: CommentView[]; counts: Record<InboxFilter, number> }> {
  const { workspaceId } = await inboxScope(userId);
  const f = isFilter(q.filter) ? q.filter : 'todo';
  const before = typeof q.before === 'string' && !Number.isNaN(Date.parse(q.before)) ? { writtenAt: { $lt: new Date(q.before) } } : {};
  const rows = await EngageComment.find({ workspaceId, ...filterQuery(f), ...before }).sort({ writtenAt: -1 }).limit(50);
  const counts = Object.fromEntries(await Promise.all(FILTERS.map(async (k) => [k, await EngageComment.countDocuments({ workspaceId, ...filterQuery(k) })]))) as Record<InboxFilter, number>;
  return { comments: await viewsOf(rows), counts };
}

/** One comment of the caller's workspace (with the right to act on it), or a 404. */
export async function commentFor(userId: string, id: unknown): Promise<IEngageComment> {
  const { workspaceId } = await inboxScope(userId);
  const _id = oid(id);
  const c = _id ? await EngageComment.findOne({ _id, workspaceId }) : null;
  if (!c) throw new InboxError(404, 'That comment is gone.');
  return c;
}

export interface AccountEngageView {
  id: string; platform: string; name: string; canEngage: boolean; status: string;
  autopilot: { on: boolean; categories: string[]; dailyCap: number; sentToday: number };
  lastPolledAt?: string; lastError?: string;
}

type AccLean = Pick<ISocialAccount, 'platform' | 'name' | 'scopes' | 'status'> & { _id: Id };

export async function accountViews(workspaceId: Id, today: string): Promise<AccountEngageView[]> {
  const accs = await SocialAccount.find({ workspaceId }).select('platform name scopes status').lean<AccLean[]>();
  const settings = await EngageSettings.find({ accountId: { $in: accs.map((a) => a._id) } }).lean<IEngageSettings[]>();
  const byAcc = new Map(settings.map((s) => [String(s.accountId), s]));
  return accs.map((a) => {
    const s = byAcc.get(String(a._id));
    return {
      id: String(a._id), platform: a.platform, name: a.name, status: a.status,
      canEngage: grants(a.platform as SocialPlatform, a.scopes ?? [], 'engage'),
      autopilot: { on: autopilotOn(s), categories: s?.autopilot.categories ?? ['praise'], dailyCap: s?.autopilot.dailyCap ?? AUTOPILOT_DEFAULT_CAP, sentToday: s?.autopilot.day === today ? s.autopilot.sent : 0 },
      lastPolledAt: s?.lastPolledAt?.toISOString(), lastError: s?.lastError || undefined,
    };
  });
}

/** Turns autopilot on or off for one account and sets its daily cap. Only safe categories are kept. */
export async function updateSettings(userId: string, accountId: unknown, body: unknown): Promise<void> {
  const { workspaceId } = await inboxScope(userId);
  const id = oid(accountId);
  const acc = id ? await SocialAccount.findOne({ _id: id, workspaceId }).select('platform scopes workspaceId').lean<AccLean & { workspaceId: Id }>() : null;
  if (!acc) throw new InboxError(404, 'That account is not connected.');
  const b = (body && typeof body === 'object' ? body : {}) as { autopilot?: { on?: unknown; dailyCap?: unknown; categories?: unknown; acknowledge?: unknown } };
  const ap = b.autopilot ?? {};
  const set: Record<string, unknown> = {};
  const unset: Record<string, ''> = {};
  if (typeof ap.on === 'boolean') {
    if (ap.on && !grants(acc.platform as SocialPlatform, acc.scopes ?? [], 'engage')) throw new InboxError(409, 'Allow Cue to answer comments on this account first.', 'needs-permission');
    // Approve first (ux-ai-trust): turning it on needs the warning accepted.
    if (ap.on && ap.acknowledge !== true) throw new InboxError(400, `${AUTOPILOT_WARNING} Confirm to turn it on.`, 'acknowledge-auto');
    set['autopilot.on'] = ap.on;
    if (ap.on) set['autopilot.ackAt'] = new Date(); else unset['autopilot.ackAt'] = '';
  }
  if (ap.dailyCap !== undefined) {
    const n = Number(ap.dailyCap);
    if (!Number.isInteger(n) || n < 1 || n > AUTOPILOT_MAX_CAP) throw new InboxError(400, `The daily limit is 1 to ${AUTOPILOT_MAX_CAP} replies.`);
    set['autopilot.dailyCap'] = n;
  }
  if (Array.isArray(ap.categories)) set['autopilot.categories'] = ap.categories.filter((c): c is string => typeof c === 'string' && (AUTOPILOT_SAFE as readonly string[]).includes(c));
  await EngageSettings.updateOne({ accountId: acc._id }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}), $setOnInsert: { workspaceId: acc.workspaceId } }, { upsert: true });
}

export interface LogView { id: string; at: string; platform: string; action: string; mode: string; text?: string; outcome: string; error?: string; quotaUnits: number }

/** What the Engager sent for this workspace, newest first. */
export async function listLog(userId: string): Promise<LogView[]> {
  const { workspaceId } = await inboxScope(userId);
  const rows = await EngageLog.find({ workspaceId }).sort({ createdAt: -1 }).limit(100).lean<Array<{ _id: Id; createdAt: Date; platform: string; action: string; mode: string; text?: string; outcome: string; error?: string; quotaUnits: number }>>();
  return rows.map((r) => ({ id: String(r._id), at: r.createdAt.toISOString(), platform: r.platform, action: r.action, mode: r.mode, text: r.text, outcome: r.outcome, error: r.error, quotaUnits: r.quotaUnits }));
}
