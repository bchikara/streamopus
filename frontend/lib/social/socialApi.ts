import { api } from '@/lib/api';
import type { PlatformRules } from './limits';

/** Publishing to YouTube and TikTok (backend services/social/, REST /api/social). */

export type SocialPlatform = 'youtube' | 'tiktok';
export const PLATFORM_NAME: Record<SocialPlatform, string> = { youtube: 'YouTube', tiktok: 'TikTok' };

export interface Quota { used: number; limit: number; remaining: number; uploadsLeft: number; resetsAt: string }
export interface PlatformStatus { setUp: boolean; audited: boolean; message: string; reviewNote: string; quota?: Quota | null }
export interface Platforms { youtube: PlatformStatus; tiktok: PlatformStatus }
/** Every platform with its state on this server: ready, built but without credentials, or not available yet (no adapter). */
export interface PlatformInfo { id: string; name: string; state: 'ready' | 'not-set-up' | 'not-available'; needs?: 'video' | 'text-or-video'; rules?: PlatformRules }
export interface Category { id: string; name: string }

export interface Account {
  id: string; platform: SocialPlatform; name: string; handle?: string; avatarUrl?: string;
  status: 'connected' | 'reconnect'; lastError?: string; connectedBy: string; mine: boolean; canDisconnect: boolean; connectedAt: string;
}

export type PostStatus = 'scheduled' | 'waiting' | 'uploading' | 'processing' | 'published' | 'inbox' | 'failed' | 'cancelled';
export interface Post {
  id: string; platform: SocialPlatform; accountId: string; accountName: string;
  source: { kind: 'export' | 'clip'; id: string; name: string };
  title: string; scheduledAt: string | null; status: PostStatus; progress: number; error?: string; notes: string[];
  url?: string; privacy: string; publishedAt?: string; createdAt: string; mine: boolean;
  /** The time came from the queue's posting times. */
  queued: boolean;
  /** The platform's fields as sent, while the post can still be edited. */
  fields?: Record<string, unknown>;
}

/** Now, a picked time, or the next free posting time. */
export type When = { mode: 'now' } | { mode: 'at'; at: string } | { mode: 'queue' };
export interface Slot { day: number; minute: number }
export interface Schedule { timeZone: string | null; slots: Slot[]; canEdit: boolean; next: string | null }
export interface SourceItem { kind: 'export' | 'clip'; id: string; name: string; showName: string; aspect?: string; durationSec?: number; at: string }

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

export async function getPlatforms(): Promise<Result<{ platforms: Platforms; categories: Category[]; available: PlatformInfo[] }>> {
  const r = (await api.get('/api/social/platforms')) as Reply<{ platforms: Platforms; categories: Category[]; available: PlatformInfo[] }>;
  return result(r, (x) => (x.platforms ? { platforms: x.platforms, categories: x.categories ?? [], available: x.available ?? [] } : undefined), 'Could not load publishing.');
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

const whenBody = (w: When) => (w.mode === 'at' ? { when: 'at', scheduledAt: w.at } : { when: w.mode });

/** `requestKey` is made once per composer: pressing Publish again after a lost answer returns the same posts. */
export async function createPosts(src: SourceRef, targets: Target[], when: When, requestKey: string): Promise<Result<Post[]>> {
  const r = (await api.post('/api/social/posts', { source: src, targets, requestKey, ...whenBody(when) })) as Reply<{ posts: Post[] }>;
  return result(r, (x) => x.posts, 'Could not publish it.');
}

/** Changes a post that has not started: its words, its time, or both. */
export async function editPost(id: string, change: { fields?: Record<string, unknown>; when?: When }): Promise<Result<Post>> {
  const body = { ...(change.fields ? { fields: change.fields } : {}), ...(change.when ? whenBody(change.when) : {}) };
  const r = (await api.patch(`/api/social/posts/${encodeURIComponent(id)}`, body)) as Reply<{ post: Post }>;
  return result(r, (x) => x.post, 'Could not change it.');
}

export async function getSchedule(): Promise<Result<Schedule>> {
  const r = (await api.get('/api/social/schedule')) as Reply<{ schedule: Schedule }>;
  return result(r, (x) => x.schedule, 'Could not load posting times.');
}

export async function saveSchedule(timeZone: string, slots: Slot[]): Promise<Result<Schedule>> {
  const r = (await api.put('/api/social/schedule', { timeZone, slots })) as Reply<{ schedule: Schedule }>;
  return result(r, (x) => x.schedule, 'Could not save posting times.');
}

export async function listSources(): Promise<Result<SourceItem[]>> {
  const r = (await api.get('/api/social/sources')) as Reply<{ sources: SourceItem[] }>;
  return result(r, (x) => x.sources, 'Could not load your videos.');
}

export async function listPosts(params: { source?: string; from?: string; to?: string } = {}): Promise<Result<Post[]>> {
  const q = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => Boolean(e[1]))).toString();
  const r = (await api.get(`/api/social/posts${q ? `?${q}` : ''}`)) as Reply<{ posts: Post[] }>;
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
  return editPost(id, { when: scheduledAt ? { mode: 'at', at: scheduledAt } : { mode: 'now' } });
}
