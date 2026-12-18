import mongoose from 'mongoose';
import { PublisherDraft } from '../../models/PublisherDraft';
import { SocialPost } from '../../models/SocialPost';
import type { StyleCandidate, StyleScope } from './styleExamples';

/**
 * Where the voice examples come from (llm/styleExamples.ts picks them): the
 * person's published posts and the Publisher drafts they approved, newest
 * first, for one platform and workspace when the call names them. Rejected
 * drafts are never read. Words the Publisher wrote (AI or rules) that nobody
 * edited count as AI-written, so the creator's own words come first.
 */

const READ = 12;

/** The words of a post's platform fields: what the creator published. */
export function postTextOf(platform: string, fields: unknown): string {
  const f = (fields && typeof fields === 'object' ? fields : {}) as Record<string, unknown>;
  const s = (k: string): string => (typeof f[k] === 'string' ? (f[k] as string).trim() : '');
  switch (platform) {
    case 'youtube': case 'facebook': return [s('title'), s('description')].filter(Boolean).join('\n');
    case 'linkedin': return s('commentary');
    case 'x': return s('text');
    default: return s('caption');
  }
}

interface PostRow { platform: string; publishedAt?: Date; createdAt: Date; publisher?: unknown; [k: string]: unknown }
interface DraftRow { platform: string; fields: Record<string, unknown>; edited: boolean; decidedAt?: Date; createdAt: Date }

export async function creatorPostSamples(userId: string, scope: StyleScope): Promise<StyleCandidate[]> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return [];
  const q: Record<string, unknown> = { userId: new mongoose.Types.ObjectId(userId) };
  if (scope.platform) q.platform = scope.platform;
  if (scope.workspaceId && mongoose.Types.ObjectId.isValid(scope.workspaceId)) q.workspaceId = new mongoose.Types.ObjectId(scope.workspaceId);
  const [posts, drafts] = await Promise.all([
    SocialPost.find({ ...q, status: 'published' }).sort({ publishedAt: -1 }).limit(READ)
      .select('platform youtube tiktok instagram facebook linkedin x publisher publishedAt createdAt').lean<PostRow[]>(),
    PublisherDraft.find({ ...q, status: { $in: ['approved', 'queued'] } }).sort({ decidedAt: -1 }).limit(READ)
      .select('platform fields edited decidedAt createdAt').lean<DraftRow[]>(),
  ]);
  return [
    ...posts.map((p): StyleCandidate => ({ text: postTextOf(p.platform, p[p.platform]), platform: p.platform, at: p.publishedAt ?? p.createdAt, by: p.publisher ? 'ai' : 'creator' })),
    ...drafts.map((d): StyleCandidate => ({ text: postTextOf(d.platform, d.fields), platform: d.platform, at: d.decidedAt ?? d.createdAt, by: d.edited ? 'creator' : 'ai' })),
  ];
}
