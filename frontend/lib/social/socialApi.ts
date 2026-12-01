import { api } from '@/lib/api';

/** Connected accounts: publishing to YouTube and TikTok, going live on YouTube and Twitch by signing in (backend services/social/, REST /api/social). */

export type SocialPlatform = 'youtube' | 'tiktok' | 'twitch';
export const PLATFORM_NAME: Record<SocialPlatform, string> = { youtube: 'YouTube', tiktok: 'TikTok', twitch: 'Twitch' };
/** What a connection is for: each adds its own permissions on the platform. */
export type ConnectPurpose = 'publish' | 'live';

export interface Quota { used: number; limit: number; remaining: number; uploadsLeft: number; resetsAt: string }
export interface PlatformStatus { setUp: boolean; audited: boolean; message: string; reviewNote: string; quota?: Quota | null }
export interface Platforms { youtube: PlatformStatus; tiktok: PlatformStatus; twitch?: PlatformStatus }
export interface Category { id: string; name: string }

export interface Account {
  id: string; platform: SocialPlatform; name: string; handle?: string; avatarUrl?: string;
  status: 'connected' | 'reconnect'; lastError?: string; connectedBy: string; mine: boolean; canDisconnect: boolean; connectedAt: string;
  /** What its permissions allow (older servers send none: treat as publishing only). */
  can?: { publish: boolean; live: boolean };
}

export type PostStatus = 'scheduled' | 'waiting' | 'uploading' | 'processing' | 'published' | 'inbox' | 'failed' | 'cancelled';
export interface Post {
  id: string; platform: 'youtube' | 'tiktok'; accountId: string; accountName: string;
  source: { kind: 'export' | 'clip'; id: string; name: string };
  title: string; scheduledAt: string | null; status: PostStatus; progress: number; error?: string; notes: string[];
  url?: string; privacy: string; publishedAt?: string; createdAt: string; mine: boolean;
}

export interface SourceRef { kind: 'export' | 'clip'; id: string; aspect?: string }
export interface ComposeSource { kind: 'export' | 'clip'; id: string; name: string; aspect: string; durationSec?: number; sizeBytes: number; hasThumbnail: boolean; chapters: number; short: boolean }
export interface ComposeDraft { youtube: { title: string; description: string; tags: string[] }; tiktok: { caption: string }; chapterText: string }

export interface CreatorInfo {
  nickname: string; username: string; avatarUrl: string; privacyOptions: string[];
  commentDisabled: boolean; duetDisabled: boolean; stitchDisabled: boolean; maxDurationSec: number;
}

export interface YoutubeInput { title: string; description: string; tags: string[]; categoryId: string; privacy: 'private' | 'unlisted' | 'public'; madeForKids: boolean | null; thumbnail: boolean; chapters: boolean }
export interface TiktokInput { caption: string; mode: 'direct' | 'inbox'; privacy: string; disableComment: boolean; disableDuet: boolean; disableStitch: boolean }
export interface Target { accountId: string; youtube?: YoutubeInput; tiktok?: TiktokInput }

type Reply<T> = { success?: boolean; message?: string; code?: string; status?: number } & Partial<T>;
export type Result<T> = { ok: true; value: T } | { ok: false; message: string; code?: string };

function result<B, T>(r: Reply<B>, pick: (r: Reply<B>) => T | undefined, fallback: string): Result<T> {
  const v = r.success ? pick(r) : undefined;
  if (v !== undefined) return { ok: true, value: v };
  return { ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback, code: r.code };
}

export async function getPlatforms(): Promise<Result<{ platforms: Platforms; categories: Category[] }>> {
  const r = (await api.get('/api/social/platforms')) as Reply<{ platforms: Platforms; categories: Category[] }>;
  return result(r, (x) => (x.platforms ? { platforms: x.platforms, categories: x.categories ?? [] } : undefined), 'Could not load publishing.');
}

export async function getAccounts(): Promise<Result<Account[]>> {
  const r = (await api.get('/api/social/accounts')) as Reply<{ accounts: Account[] }>;
  return result(r, (x) => x.accounts, 'Could not load connected accounts.');
}

export async function connect(platform: SocialPlatform, purpose?: ConnectPurpose | ConnectPurpose[]): Promise<Result<string>> {
  const r = (await api.post(`/api/social/accounts/${platform}/connect`, purpose ? { purpose } : undefined)) as Reply<{ url: string }>;
  return result(r, (x) => x.url, 'Could not start connecting.');
}

/**
 * Sends this tab to the platform's sign-in, or with `newTab` opens it in a
 * new tab (so a half-edited setup is kept). The new tab is opened before
 * asking the server, or the browser would block it.
 */
export async function startConnect(platform: SocialPlatform, purpose: ConnectPurpose | ConnectPurpose[] | undefined, newTab: boolean): Promise<Result<true>> {
  const tab = newTab ? window.open('about:blank', '_blank') : null;
  if (tab) tab.opener = null;
  const r = await connect(platform, purpose);
  if (!r.ok) { tab?.close(); return r; }
  if (tab) tab.location.href = r.value; else window.location.assign(r.value);
  return { ok: true, value: true };
}

export interface TwitchCategory { id: string; name: string }

export async function twitchCategories(accountId: string, q: string): Promise<Result<TwitchCategory[]>> {
  const r = (await api.get(`/api/social/accounts/${encodeURIComponent(accountId)}/twitch-categories?q=${encodeURIComponent(q)}`)) as Reply<{ categories: TwitchCategory[] }>;
  return result(r, (x) => x.categories, 'Could not search Twitch categories.');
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
