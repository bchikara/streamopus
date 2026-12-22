import { api } from '@/lib/api';
import type { DisconnectImpact } from './disconnectWords';
import type { PlatformRules } from './limits';

/** Connected accounts: publishing to YouTube, TikTok, Instagram, Facebook Pages, LinkedIn and X, going live on YouTube and Twitch by signing in (backend services/social/, REST /api/social). */

export type SocialPlatform = 'youtube' | 'tiktok' | 'instagram' | 'facebook' | 'linkedin' | 'x' | 'twitch';
export const SOCIAL_PLATFORMS: readonly SocialPlatform[] = ['youtube', 'tiktok', 'instagram', 'facebook', 'linkedin', 'x', 'twitch'];
export const isSocialPlatform = (v: unknown): v is SocialPlatform => (SOCIAL_PLATFORMS as readonly unknown[]).includes(v);
/** Where videos can be posted; Twitch is for going live only. */
export type PublishPlatform = Exclude<SocialPlatform, 'twitch'>;
export const PLATFORM_NAME: Record<SocialPlatform, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', x: 'X', twitch: 'Twitch' };
/** What a connection is for: each adds its own permissions on the platform. */
export type ConnectPurpose = 'publish' | 'live' | 'engage' | 'analytics' | 'alerts' | 'moderate';

export interface Quota { used: number; limit: number; remaining: number; uploadsLeft: number; resetsAt: string; uploadUnits?: number; captionUnits?: number }
export interface PlatformStatus { setUp: boolean; audited: boolean; message: string; reviewNote: string; liveMessage?: string; quota?: Quota | null; postsPerDay?: number; reelsPerDay?: number; orgPosting?: boolean }
export type Platforms = Record<SocialPlatform, PlatformStatus>;
/** Meta's caption and video limits (backend metaRules.ts META_LIMITS). */
export interface MetaLimits {
  igCaption: number; igHashtags: number; igMentions: number; igReelMinSec: number; igReelMaxSec: number; igMaxBytes: number;
  fbReelMinSec: number; fbReelMaxSec: number; fbVideoMaxSec: number; fbMaxBytes: number; fbTitle: number; fbDescription: number;
}
/** Every platform with its state on this server: ready, built but without credentials, or not available yet (no adapter). */
/** How a platform takes the AI label (backend services/social/aiDisclosure.ts): its API field, or the line in `captionKey`. */
export interface DisclosureInfo { field: string | null; onlyWhen?: { key: string; value: string }; captionKey: string | null }
export interface PlatformInfo { id: string; name: string; state: 'ready' | 'not-set-up' | 'not-available'; needs?: 'video' | 'text-or-video'; rules?: PlatformRules; disclosure?: DisclosureInfo }
export interface Category { id: string; name: string }

export interface Account {
  id: string; platform: SocialPlatform; name: string; handle?: string; avatarUrl?: string;
  status: 'connected' | 'reconnect'; lastError?: string; connectedBy: string; mine: boolean; canDisconnect: boolean; connectedAt: string;
  organizations?: Array<{ urn: string; name: string }>; textLimit?: number;
  /** What its permissions allow (older servers send none: treat as publishing only). */
  can?: { publish: boolean; live: boolean; engage?: boolean; analytics?: boolean; moderate?: boolean };
}

export type PostStatus = 'scheduled' | 'waiting' | 'uploading' | 'processing' | 'published' | 'inbox' | 'failed' | 'cancelled';
export interface Post {
  id: string; platform: PublishPlatform; accountId: string; accountName: string;
  source: { kind: 'export' | 'clip'; id: string; name: string };
  title: string; scheduledAt: string | null; status: PostStatus; progress: number; error?: string; notes: string[];
  url?: string; privacy: string; publishedAt?: string; createdAt: string; mine: boolean;
  /** The time came from the queue's posting times. */
  queued: boolean;
  /** The platform's fields as sent, while the post can still be edited. */
  fields?: Record<string, unknown>;
  /** The AI label: by the platform's field, a line in the words, or (TikTok drafts) in the app. `required`: made with an AI avatar. */
  aiDisclosure?: { how: 'field' | 'caption' | 'in-app'; field?: string; required: boolean };
  /** Kept in the queue until its account is reconnected; `error` then says so. */
  hold?: 'reconnect' | 'suspended' | 'trash' | 'approval';
  /** Deleted on the platform from Cue (Settings > AI activity undo). */
  removedAt?: string;
  /** Why it failed, which picks the fix offered (lib/social/postStatus.ts postFixes). */
  failureKind?: 'reconnect' | 'policy' | 'gave-up' | 'other';
  /** A short failure: Cue tries again by itself at this time; `error` holds the plain reason. */
  nextTryAt?: string;
}

/** Now, a picked time, or the next free posting time. */
export type When = { mode: 'now' } | { mode: 'at'; at: string } | { mode: 'queue' };
export interface Slot { day: number; minute: number }
export interface Schedule { timeZone: string | null; slots: Slot[]; canEdit: boolean; next: string | null }
export interface SourceItem { kind: 'export' | 'clip'; id: string; name: string; showName: string; aspect?: string; durationSec?: number; at: string }

export interface SourceRef { kind: 'export' | 'clip'; id: string; aspect?: string }
export interface ComposeSource { kind: 'export' | 'clip'; id: string; name: string; aspect: string; durationSec?: number; sizeBytes: number; hasThumbnail: boolean; chapters: number; short: boolean; aiGenerated?: boolean; captionChoices?: CaptionChoice[]; /** A reminder when the take may hold music (backend utils/musicFilter.ts); not a copyright check. */ copyright?: string | null }
/** A caption language a long video export can take to YouTube: the transcript's own, or a translation. */
export interface CaptionChoice { language: string; name: string; original: boolean }
export interface ComposeDraft {
  youtube: { title: string; description: string; tags: string[] }; tiktok: { caption: string };
  instagram: { caption: string }; facebook: { title: string; description: string; format: 'reel' | 'video' }; chapterText: string;
  linkedin: { commentary: string }; x: { text: string };
}

export interface CreatorInfo {
  nickname: string; username: string; avatarUrl: string; privacyOptions: string[];
  commentDisabled: boolean; duetDisabled: boolean; stitchDisabled: boolean; maxDurationSec: number;
}

export interface YoutubeInput { title: string; description: string; tags: string[]; categoryId: string; privacy: 'private' | 'unlisted' | 'public'; madeForKids: boolean | null; thumbnail: boolean; chapters: boolean; captions?: string[]; aiGenerated?: boolean }
export interface TiktokInput { caption: string; mode: 'direct' | 'inbox'; privacy: string; disableComment: boolean; disableDuet: boolean; disableStitch: boolean; aiGenerated?: boolean }
export interface InstagramInput { caption: string; placement: 'reels_and_feed' | 'reels_only'; coverAtSec: number | null; aiGenerated?: boolean }
export interface FacebookInput { format: 'reel' | 'video'; title: string; description: string; aiGenerated?: boolean }
export interface LinkedinInput { commentary: string; title: string; author: string }
export interface XInput { text: string; thread: string[]; aiGenerated?: boolean }
export interface Target { accountId: string; youtube?: YoutubeInput; tiktok?: TiktokInput; instagram?: InstagramInput; facebook?: FacebookInput; linkedin?: LinkedinInput; x?: XInput }

type Reply<T> = { success?: boolean; message?: string; code?: string; status?: number } & Partial<T>;
export type Result<T> = { ok: true; value: T } | { ok: false; message: string; code?: string };

function result<B, T>(r: Reply<B>, pick: (r: Reply<B>) => T | undefined, fallback: string): Result<T> {
  const v = r.success ? pick(r) : undefined;
  if (v !== undefined) return { ok: true, value: v };
  return { ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback, code: r.code };
}

const OFF: PlatformStatus = { setUp: false, audited: false, message: '', reviewNote: '' };

export async function getPlatforms(): Promise<Result<{ platforms: Platforms; categories: Category[]; metaLimits: MetaLimits | null; available: PlatformInfo[] }>> {
  const r = (await api.get('/api/social/platforms')) as Reply<{ platforms: Partial<Platforms>; categories: Category[]; metaLimits: MetaLimits; available: PlatformInfo[] }>;
  // An older server without Meta answers two platforms; the others read as not set up.
  const all = (p: Partial<Platforms>): Platforms => ({ youtube: p.youtube ?? OFF, tiktok: p.tiktok ?? OFF, instagram: p.instagram ?? OFF, facebook: p.facebook ?? OFF, linkedin: p.linkedin ?? OFF, x: p.x ?? OFF, twitch: p.twitch ?? OFF });
  return result(r, (x) => (x.platforms ? { platforms: all(x.platforms), categories: x.categories ?? [], metaLimits: x.metaLimits ?? null, available: x.available ?? [] } : undefined), 'Could not load publishing.');
}

export async function getAccounts(): Promise<Result<Account[]>> {
  const r = (await api.get('/api/social/accounts')) as Reply<{ accounts: Account[] }>;
  return result(r, (x) => x.accounts, 'Could not load connected accounts.');
}

/** `back: 'publish'` brings the browser back to Publish (one-click Reconnect from a held post or the health banner). */
export async function connect(platform: SocialPlatform, purpose?: ConnectPurpose | ConnectPurpose[], back?: 'publish'): Promise<Result<string>> {
  const body = purpose || back ? { ...(purpose ? { purpose } : {}), ...(back ? { back } : {}) } : undefined;
  const r = (await api.post(`/api/social/accounts/${platform}/connect`, body)) as Reply<{ url: string }>;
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

/** One-click Reconnect from Publish: sign in again on the platform, come back to Publish. */
export async function startReconnect(platform: SocialPlatform): Promise<Result<true>> {
  const r = await connect(platform, undefined, 'publish');
  if (!r.ok) return r;
  window.location.href = r.value;
  return { ok: true, value: true };
}

export interface TwitchCategory { id: string; name: string }

export async function twitchCategories(accountId: string, q: string): Promise<Result<TwitchCategory[]>> {
  const r = (await api.get(`/api/social/accounts/${encodeURIComponent(accountId)}/twitch-categories?q=${encodeURIComponent(q)}`)) as Reply<{ categories: TwitchCategory[] }>;
  return result(r, (x) => x.categories, 'Could not search Twitch categories.');
}

/** What stops working if this account is disconnected (backend services/social/disconnectImpact.ts). */
export async function disconnectImpact(id: string): Promise<Result<DisconnectImpact>> {
  const r = (await api.get(`/api/social/accounts/${encodeURIComponent(id)}/disconnect-impact`)) as Reply<{ impact: DisconnectImpact }>;
  return result(r, (x) => x.impact, 'Could not check what disconnecting stops.');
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
  const r = (await api.get(`/api/social/compose?${q.toString()}`)) as Reply<{ source: ComposeSource; draft: ComposeDraft; captions?: CaptionChoice[] }>;
  return result(r, (x) => (x.source && x.draft ? { source: { ...x.source, captionChoices: x.captions ?? [] }, draft: x.draft } : undefined), 'Could not open the composer.');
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
