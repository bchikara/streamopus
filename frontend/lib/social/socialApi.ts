import { api } from '@/lib/api';

/** Publishing to YouTube, TikTok, Instagram, Facebook Pages, LinkedIn and X (backend services/social/, REST /api/social). */

export type SocialPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'linkedin' | 'x';
export const SOCIAL_PLATFORMS: readonly SocialPlatform[] = ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x'];
export const isSocialPlatform = (v: unknown): v is SocialPlatform => (SOCIAL_PLATFORMS as readonly unknown[]).includes(v);
export const PLATFORM_NAME: Record<SocialPlatform, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', x: 'X' };

export interface Quota { used: number; limit: number; remaining: number; uploadsLeft: number; resetsAt: string }
export interface PlatformStatus { setUp: boolean; audited: boolean; message: string; reviewNote: string; quota?: Quota | null; postsPerDay?: number; reelsPerDay?: number; orgPosting?: boolean }
export type Platforms = Record<SocialPlatform, PlatformStatus>;
/** Meta's caption and video limits (backend metaRules.ts META_LIMITS). */
export interface MetaLimits {
  igCaption: number; igHashtags: number; igMentions: number; igReelMinSec: number; igReelMaxSec: number; igMaxBytes: number;
  fbReelMinSec: number; fbReelMaxSec: number; fbVideoMaxSec: number; fbMaxBytes: number; fbTitle: number; fbDescription: number;
}
export interface Category { id: string; name: string }

export interface Account {
  id: string; platform: SocialPlatform; name: string; handle?: string; avatarUrl?: string;
  status: 'connected' | 'reconnect'; lastError?: string; connectedBy: string; mine: boolean; canDisconnect: boolean; connectedAt: string;
  organizations?: Array<{ urn: string; name: string }>; textLimit?: number;
}

export type PostStatus = 'scheduled' | 'waiting' | 'uploading' | 'processing' | 'published' | 'inbox' | 'failed' | 'cancelled';
export interface Post {
  id: string; platform: SocialPlatform; accountId: string; accountName: string;
  source: { kind: 'export' | 'clip'; id: string; name: string };
  title: string; scheduledAt: string | null; status: PostStatus; progress: number; error?: string; notes: string[];
  url?: string; privacy: string; publishedAt?: string; createdAt: string; mine: boolean;
}

export interface SourceRef { kind: 'export' | 'clip'; id: string; aspect?: string }
export interface ComposeSource { kind: 'export' | 'clip'; id: string; name: string; aspect: string; durationSec?: number; sizeBytes: number; hasThumbnail: boolean; chapters: number; short: boolean }
export interface ComposeDraft {
  youtube: { title: string; description: string; tags: string[] }; tiktok: { caption: string };
  instagram: { caption: string }; facebook: { title: string; description: string; format: 'reel' | 'video' }; chapterText: string;
  linkedin?: { commentary: string }; x?: { text: string };
}

export interface CreatorInfo {
  nickname: string; username: string; avatarUrl: string; privacyOptions: string[];
  commentDisabled: boolean; duetDisabled: boolean; stitchDisabled: boolean; maxDurationSec: number;
}

export interface YoutubeInput { title: string; description: string; tags: string[]; categoryId: string; privacy: 'private' | 'unlisted' | 'public'; madeForKids: boolean | null; thumbnail: boolean; chapters: boolean }
export interface TiktokInput { caption: string; mode: 'direct' | 'inbox'; privacy: string; disableComment: boolean; disableDuet: boolean; disableStitch: boolean }
export interface InstagramInput { caption: string; placement: 'reels_and_feed' | 'reels_only'; coverAtSec: number | null }
export interface FacebookInput { format: 'reel' | 'video'; title: string; description: string }
export interface LinkedinInput { commentary: string; title: string; author: string }
export interface XInput { text: string; thread: string[] }
export interface Target { accountId: string; youtube?: YoutubeInput; tiktok?: TiktokInput; instagram?: InstagramInput; facebook?: FacebookInput; linkedin?: LinkedinInput; x?: XInput }

type Reply<T> = { success?: boolean; message?: string; code?: string; status?: number } & Partial<T>;
export type Result<T> = { ok: true; value: T } | { ok: false; message: string; code?: string };

function result<B, T>(r: Reply<B>, pick: (r: Reply<B>) => T | undefined, fallback: string): Result<T> {
  const v = r.success ? pick(r) : undefined;
  if (v !== undefined) return { ok: true, value: v };
  return { ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback, code: r.code };
}

const OFF: PlatformStatus = { setUp: false, audited: false, message: '', reviewNote: '' };

export async function getPlatforms(): Promise<Result<{ platforms: Platforms; categories: Category[]; metaLimits: MetaLimits | null }>> {
  const r = (await api.get('/api/social/platforms')) as Reply<{ platforms: Partial<Platforms>; categories: Category[]; metaLimits: MetaLimits }>;
  // An older server without Meta answers two platforms; the others read as not set up.
  const all = (p: Partial<Platforms>): Platforms => ({ youtube: p.youtube ?? OFF, tiktok: p.tiktok ?? OFF, instagram: p.instagram ?? OFF, facebook: p.facebook ?? OFF, linkedin: p.linkedin ?? OFF, x: p.x ?? OFF });
  return result(r, (x) => (x.platforms ? { platforms: all(x.platforms), categories: x.categories ?? [], metaLimits: x.metaLimits ?? null } : undefined), 'Could not load publishing.');
}

export async function getAccounts(): Promise<Result<Account[]>> {
  const r = (await api.get('/api/social/accounts')) as Reply<{ accounts: Account[] }>;
  return result(r, (x) => x.accounts, 'Could not load connected accounts.');
}

export async function connect(platform: SocialPlatform): Promise<Result<string>> {
  const r = (await api.post(`/api/social/accounts/${platform}/connect`)) as Reply<{ url: string }>;
  return result(r, (x) => x.url, 'Could not start connecting.');
}

export async function disconnect(id: string): Promise<Result<true>> {
  const r = (await api.delete(`/api/social/accounts/${encodeURIComponent(id)}`)) as Reply<object>;
  return result(r, () => true as const, 'Could not disconnect it.');
}

export async function getCreatorInfo(accountId: string): Promise<Result<CreatorInfo>> {
  const r = (await api.get(`/api/social/accounts/${encodeURIComponent(accountId)}/creator-info`)) as Reply<{ info: CreatorInfo }>;
  return result(r, (x) => x.info, 'Could not ask TikTok about this account.');
}

export async function getCompose(src: SourceRef): Promise<Result<{ source: ComposeSource; draft: ComposeDraft }>> {
  const q = new URLSearchParams({ kind: src.kind, id: src.id, ...(src.aspect ? { aspect: src.aspect } : {}) });
  const r = (await api.get(`/api/social/compose?${q.toString()}`)) as Reply<{ source: ComposeSource; draft: ComposeDraft }>;
  return result(r, (x) => (x.source && x.draft ? { source: x.source, draft: x.draft } : undefined), 'Could not open the composer.');
}

export async function createPosts(src: SourceRef, targets: Target[], scheduledAt: string | null): Promise<Result<Post[]>> {
  const r = (await api.post('/api/social/posts', { source: src, targets, scheduledAt })) as Reply<{ posts: Post[] }>;
  return result(r, (x) => x.posts, 'Could not publish it.');
}

export async function listPosts(params: { source?: string } = {}): Promise<Result<Post[]>> {
  const q = params.source ? `?source=${encodeURIComponent(params.source)}` : '';
  const r = (await api.get(`/api/social/posts${q}`)) as Reply<{ posts: Post[] }>;
  return result(r, (x) => x.posts, 'Could not load posts.');
}

export async function cancelPost(id: string): Promise<Result<string>> {
  const r = (await api.delete(`/api/social/posts/${encodeURIComponent(id)}`)) as Reply<{ result: string }>;
  return result(r, (x) => x.result, 'Could not cancel it.');
}

export async function retryPost(id: string): Promise<Result<Post>> {
  const r = (await api.post(`/api/social/posts/${encodeURIComponent(id)}/retry`)) as Reply<{ post: Post }>;
  return result(r, (x) => x.post, 'Could not try again.');
}

export async function reschedulePost(id: string, scheduledAt: string | null): Promise<Result<Post>> {
  const r = (await api.patch(`/api/social/posts/${encodeURIComponent(id)}`, { scheduledAt })) as Reply<{ post: Post }>;
  return result(r, (x) => x.post, 'Could not move it.');
}
