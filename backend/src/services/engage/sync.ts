import mongoose from 'mongoose';
import { EngageComment, EngageSettings, type IEngageComment, type IEngageSettings } from '../../models/EngageComment';
import { SocialPost } from '../../models/SocialPost';
import { accountById, tokenDepsFor } from '../social/accounts';
import type { SocialConfig } from '../social/config';
import { grants } from '../social/oauth';
import { withToken } from '../social/tokens';
import { isSocialError, type Http, type SocialPlatform } from '../social/types';
import type { EngageBudget } from './budget';
import { classify } from './classify';
import { sentimentOf } from '../../utils/sentimentRules';
import { rulesDraft, type DraftContext } from './draft';
import { notifyFlagged } from './flag';
import { adapterFor } from './platforms';
import type { EngageAdapter, FetchedComment } from './types';

/**
 * One poll of one connected account: list new comments, keep only those on
 * videos Cue published for it (SocialPost.remoteId), store the minimum of
 * each (models/EngageComment.ts), sort them (classify.ts), hide spam in the
 * inbox, mark ones the creator already answered on the platform, and give
 * the rest a rule-based draft. Stops paging at the newest comment seen last
 * time, at the retention window, or after MAX_PAGES. Never spends quota for
 * an account without a Cue post, or past the Engager's budget.
 */

export const MAX_PAGES = 5;
type Id = mongoose.Types.ObjectId;

export interface SyncDeps { http: Http; budget: EngageBudget; keepDays: number; pollMin: number; cfg?: SocialConfig; now?: () => number }
export interface SyncResult { added: number; pages: number; units: number; skipped?: string }

interface PostLean { _id: Id; remoteId: string; publishedAt?: Date; createdAt: Date; youtube?: { title?: string; description?: string }; tiktok?: { caption?: string }; source: { name: string } }

async function nextPoll(accountId: Id, set: Record<string, unknown>, minutes: number, now: number): Promise<void> {
  await EngageSettings.updateOne({ accountId }, { $set: { ...set, nextPollAt: new Date(now + minutes * 60_000) } });
}

function rowFor(c: FetchedComment, acc: { _id: Id; workspaceId: Id; platform: string }, post: PostLean, voice: string[], keepMs: number) {
  const cls = classify(c.text);
  const answered = c.ownerReplies.length > 0;
  const status = answered ? 'answered' : cls.category === 'spam' ? 'hidden' : cls.category === 'abuse' ? 'escalated' : 'new';
  const draft = rulesDraft({ category: cls.category, commenter: c.author.handle, commentText: c.text, voice });
  return {
    workspaceId: acc.workspaceId, accountId: acc._id, platform: acc.platform, externalId: c.externalId, threadId: c.threadId,
    remoteVideoId: c.remoteVideoId, postId: post._id, author: c.author, text: c.text, writtenAt: c.writtenAt,
    category: cls.category, reason: cls.reason, status, sentiment: sentimentOf(c.text, cls.category), sentimentBy: 'rules' as const,
    ...(draft.text && status === 'new' ? { draft: { text: draft.text, by: draft.by, at: new Date() } } : {}),
    purgeAt: new Date(c.writtenAt.getTime() + keepMs),
  };
}

interface PageWalk { found: FetchedComment[]; pages: number; units: number; stoppedBy?: string }

async function walk(adapter: EngageAdapter, token: string, ownerId: string, mediaIds: string[], floor: number, deps: SyncDeps, now: number): Promise<PageWalk> {
  const out: PageWalk = { found: [], pages: 0, units: 0 };
  const targets = adapter.listsBy === 'channel' ? [undefined] : mediaIds;
  for (const mediaId of targets) {
    let pageToken: string | undefined;
    for (let i = 0; i < MAX_PAGES; i++) {
      if (!(await deps.budget.canSpend(adapter.costs.list, now))) { out.stoppedBy = 'quota'; return out; }
      const page = await adapter.list(deps.http, token, { ownerId, pageToken, mediaId });
      await deps.budget.spend(page.units, now);
      out.units += page.units;
      out.pages++;
      const fresh = page.comments.filter((c) => c.writtenAt.getTime() > floor);
      out.found.push(...fresh);
      if (fresh.length < page.comments.length || !page.nextPage) break;
      pageToken = page.nextPage;
    }
  }
  return out;
}

/** Polls one account. */
export async function syncAccount(settings: Pick<IEngageSettings, 'accountId' | 'cursor' | 'voice'>, deps: SyncDeps): Promise<SyncResult> {
  const now = deps.now?.() ?? Date.now();
  const acc = await accountById(settings.accountId);
  if (!acc) { await EngageSettings.deleteOne({ accountId: settings.accountId }); return { added: 0, pages: 0, units: 0, skipped: 'gone' }; }
  const adapter = adapterFor(acc.platform);
  if (!adapter) return { added: 0, pages: 0, units: 0, skipped: 'platform' };
  if (!grants(acc.platform as SocialPlatform, acc.scopes ?? [], 'engage')) {
    await nextPoll(acc._id, { lastError: 'Cue needs permission to read and answer comments on this account.' }, 6 * 60, now);
    return { added: 0, pages: 0, units: 0, skipped: 'scope' };
  }
  // Per-post platforms (Instagram, Facebook) only once published: before that remoteId is Meta's upload container, not the post.
  const live = adapter.listsBy === 'post' ? ['published'] : ['processing', 'published'];
  const posts = await SocialPost.find({ accountId: acc._id, remoteId: { $exists: true, $ne: '' }, status: { $in: live } })
    .select('_id remoteId publishedAt createdAt youtube tiktok source').lean<PostLean[]>();
  const keepMs = deps.keepDays * 86_400_000;
  const recent = posts.some((p) => (p.publishedAt ?? p.createdAt).getTime() > now - 7 * 86_400_000);
  if (!posts.length) { await nextPoll(acc._id, { lastPolledAt: new Date(now) }, deps.pollMin * 4, now); return { added: 0, pages: 0, units: 0, skipped: 'no-posts' }; }
  const byVideo = new Map(posts.map((p) => [p.remoteId, p]));
  const firstPost = Math.min(...posts.map((p) => (p.publishedAt ?? p.createdAt).getTime()));
  const floor = Math.max(settings.cursor?.getTime() ?? 0, firstPost - 60_000, now - keepMs);
  let walked: PageWalk;
  try {
    walked = await withToken(acc, tokenDepsFor(acc, deps.http, deps.cfg), (t) => walk(adapter, t, acc.externalId, posts.map((p) => p.remoteId), floor, deps, now));
  } catch (error) {
    const message = isSocialError(error) ? error.message : 'Cue could not read comments. It will try again.';
    await nextPoll(acc._id, { lastError: message, lastPolledAt: new Date(now) }, deps.pollMin * (isSocialError(error) && error.kind === 'quota' ? 8 : 2), now);
    return { added: 0, pages: 0, units: 0, skipped: 'error' };
  }
  const ours = walked.found.filter((c) => byVideo.has(c.remoteVideoId));
  const voice = [...new Set([...walked.found.flatMap((c) => c.ownerReplies), ...settings.voice])].slice(0, 20);
  let added = 0;
  for (const c of ours) {
    const row = rowFor(c, acc, byVideo.get(c.remoteVideoId) as PostLean, voice, keepMs);
    const r = await EngageComment.updateOne({ accountId: acc._id, externalId: c.externalId }, { $setOnInsert: row }, { upsert: true });
    if (!r.upsertedCount) continue;
    added++;
    if (row.status === 'escalated') await notifyFlagged({ _id: r.upsertedId, workspaceId: acc.workspaceId, platform: acc.platform });
  }
  const newest = Math.max(floor, ...walked.found.map((c) => c.writtenAt.getTime()));
  await nextPoll(acc._id, {
    cursor: new Date(newest), lastPolledAt: new Date(now), voice,
    ...(walked.stoppedBy === 'quota' ? { lastError: "Today's YouTube allowance for comments is used up. Cue checks again after midnight Pacific time." } : { lastError: '' }),
  }, recent ? deps.pollMin : deps.pollMin * 4, now);
  return { added, pages: walked.pages, units: walked.units };
}

/** What a draft is written from: the post the comment is on, and the creator's own past replies. */
export async function draftContext(c: Pick<IEngageComment, 'postId' | 'accountId' | 'text' | 'author' | 'category'>): Promise<DraftContext> {
  const [post, s] = await Promise.all([
    c.postId ? SocialPost.findById(c.postId).select('youtube tiktok source').lean<Pick<PostLean, 'youtube' | 'tiktok' | 'source'>>() : null,
    EngageSettings.findOne({ accountId: c.accountId }).select('voice').lean<Pick<IEngageSettings, 'voice'>>(),
  ]);
  return {
    commentText: c.text, commenter: c.author.handle, category: c.category,
    postTitle: post?.youtube?.title ?? '', postDescription: post?.youtube?.description ?? post?.tiktok?.caption ?? '',
    sourceName: post?.source.name ?? '', voice: s?.voice ?? [],
  };
}
