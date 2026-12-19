import { api } from '@/lib/api';
import type { InboxFilter } from './inbox';

/** The Engager (backend services/engage/, REST /api/engage): comments on published posts and drafted replies. */

export type EngageCategory = 'question' | 'praise' | 'spam' | 'abuse' | 'negative' | 'sensitive' | 'other';
export type CommentStatus = 'new' | 'sending' | 'sent' | 'answered' | 'hidden' | 'escalated' | 'done';

export interface InboxComment {
  id: string; platform: string; accountId: string; accountName: string;
  post: { id: string; title: string; source: string; url?: string } | null;
  author: string; text: string; writtenAt: string; category: EngageCategory; reason: string; status: CommentStatus;
  draft?: { text: string; by: 'ai' | 'rules' | 'person' }; reply?: { text: string; at?: string; by: 'person' | 'autopilot' };
  sendError?: string; hiddenOnPlatform: boolean; link?: string;
}

/** state: 'ready'; 'not-set-up' (Cue has not turned it on yet: "coming soon"); 'not-available' (the platform does not allow it). Older servers send none (lib/engage/platforms.ts engageState). */
export interface EngagePlatformStatus { platform: string; available: boolean; state?: 'ready' | 'not-set-up' | 'not-available'; message: string }
export interface EngageAccount {
  id: string; platform: string; name: string; canEngage: boolean; status: string;
  autopilot: { on: boolean; categories: string[]; dailyCap: number; sentToday: number };
  lastPolledAt?: string; lastError?: string;
}
export interface EngageStatus { platforms: EngagePlatformStatus[]; accounts: EngageAccount[]; quota: { used: number; cap: number } }
export interface LogRow { id: string; at: string; platform: string; action: 'reply' | 'hide'; mode: 'person' | 'autopilot'; text?: string; outcome: 'sent' | 'failed'; error?: string; quotaUnits: number }

type Reply<T> = { success?: boolean; message?: string; code?: string; status?: number } & Partial<T>;
export type Result<T> = { ok: true; value: T } | { ok: false; message: string; code?: string };

function result<B, T>(r: Reply<B>, pick: (r: Reply<B>) => T | undefined, fallback: string): Result<T> {
  const v = r.success ? pick(r) : undefined;
  if (v !== undefined) return { ok: true, value: v };
  return { ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback, code: r.code };
}

const path = (id: string, what = '') => `/api/engage/comments/${encodeURIComponent(id)}${what ? `/${what}` : ''}`;

export async function getStatus(): Promise<Result<EngageStatus>> {
  const r = (await api.get('/api/engage/status')) as Reply<EngageStatus>;
  return result(r, (x) => (x.platforms && x.accounts && x.quota ? { platforms: x.platforms, accounts: x.accounts, quota: x.quota } : undefined), 'Could not load comments.');
}

export async function listComments(filter: InboxFilter): Promise<Result<{ comments: InboxComment[]; counts: Record<InboxFilter, number> }>> {
  const r = (await api.get(`/api/engage/comments?filter=${filter}`)) as Reply<{ comments: InboxComment[]; counts: Record<InboxFilter, number> }>;
  return result(r, (x) => (x.comments && x.counts ? { comments: x.comments, counts: x.counts } : undefined), 'Could not load comments.');
}

const one = (r: Reply<{ comment: InboxComment }>, fallback: string): Result<InboxComment> => result(r, (x) => x.comment, fallback);

export async function sendReply(id: string, text: string): Promise<Result<InboxComment>> {
  return one((await api.post(path(id, 'send'), { text })) as Reply<{ comment: InboxComment }>, 'The reply was not sent. Try again.');
}

export async function saveDraft(id: string, text: string): Promise<Result<InboxComment>> {
  return one((await api.patch(path(id, 'draft'), { text })) as Reply<{ comment: InboxComment }>, 'Could not save the draft.');
}

export async function redraft(id: string): Promise<Result<InboxComment>> {
  return one((await api.post(path(id, 'draft'))) as Reply<{ comment: InboxComment }>, 'Could not write a draft.');
}

export async function hide(id: string, onPlatform: boolean): Promise<Result<InboxComment>> {
  return one((await api.post(path(id, 'hide'), { onPlatform })) as Reply<{ comment: InboxComment }>, 'Could not hide it.');
}

export async function act(id: string, what: 'unhide' | 'escalate' | 'done' | 'reopen'): Promise<Result<InboxComment>> {
  return one((await api.post(path(id, what))) as Reply<{ comment: InboxComment }>, 'That did not work. Try again.');
}

/** Turning autopilot on sends `acknowledge: true`: the person saw the one-line warning first (backend engage/inbox.ts). */
export async function setAutopilot(accountId: string, autopilot: { on?: boolean; dailyCap?: number; acknowledge?: boolean }): Promise<Result<EngageAccount[]>> {
  const r = (await api.patch(`/api/engage/accounts/${encodeURIComponent(accountId)}/settings`, { autopilot })) as Reply<{ accounts: EngageAccount[] }>;
  return result(r, (x) => x.accounts, 'Could not save the settings.');
}

export async function checkNow(accountId: string): Promise<Result<{ checked: boolean; added: number }>> {
  const r = (await api.post(`/api/engage/accounts/${encodeURIComponent(accountId)}/check`)) as Reply<{ checked: boolean; added: number }>;
  return result(r, (x) => (typeof x.checked === 'boolean' ? { checked: x.checked, added: x.added ?? 0 } : undefined), 'Could not check for comments.');
}

export async function getLog(): Promise<Result<LogRow[]>> {
  const r = (await api.get('/api/engage/log')) as Reply<{ log: LogRow[] }>;
  return result(r, (x) => x.log, 'Could not load what was sent.');
}
