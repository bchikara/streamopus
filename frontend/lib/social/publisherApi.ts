import { api } from '@/lib/api';
import type { Result } from './socialApi';
import type { PublisherMode } from './publisherWords';

/** The Publisher worker (backend services/publisher/, REST /api/social/publisher). */

export interface PublisherAccount {
  accountId: string; name: string; platform: string; status: string; platformState: 'ready' | 'not-set-up' | 'not-available';
  mode: PublisherMode; autoThreshold: number; dailyCap: number; weeklyCap: number; madeForKids: boolean; canAuto: boolean;
}

export interface Publisher {
  workspaceId: string; enabled: boolean; paused: boolean; draftThreshold: number;
  quietHours: { on: boolean; startMinute: number; endMinute: number };
  timeZone: string | null; hasSlots: boolean; canEdit: boolean; aiCopy: boolean;
  accounts: PublisherAccount[]; unavailable: Array<{ id: string; name: string }>; pending: number;
  /** Platforms the Publisher can post to and their state here ('ready' or 'not-set-up'); absent from an older server. */
  platforms?: Array<{ id: string; name: string; state: string }>;
  lastRun: { at: string; drafted: number; autoApproved: number; skipped: number; note: string } | null;
}

export type DraftStatus = 'pending' | 'approved' | 'queued' | 'rejected' | 'failed';
export interface Draft {
  id: string; platform: string; accountId: string; accountName: string;
  clip: { id: string; title: string; score: number }; recordingId: string;
  fields: Record<string, unknown>; copyBy: 'ai' | 'rules'; proposedAt: string | null; why: { clip: string; time: string };
  status: DraftStatus; auto: boolean; edited: boolean; error?: string; postId?: string; createdAt: string; decidedAt?: string;
}

export interface LogLine { id: string; kind: string; message: string; at: string }

type Reply<T> = { success?: boolean; message?: string; code?: string; status?: number } & Partial<T>;

function result<B, T>(r: Reply<B>, pick: (r: Reply<B>) => T | undefined, fallback: string): Result<T> {
  const v = r.success ? pick(r) : undefined;
  if (v !== undefined) return { ok: true, value: v };
  return { ok: false, message: r.status === 0 ? 'Cue could not be reached. Check your connection.' : r.message || fallback, code: r.code };
}

export async function getPublisher(): Promise<Result<Publisher>> {
  return result((await api.get('/api/social/publisher')) as Reply<{ publisher: Publisher }>, (x) => x.publisher, 'Could not load the Publisher.');
}

export async function savePublisher(change: Partial<Pick<Publisher, 'enabled' | 'draftThreshold' | 'quietHours'>>): Promise<Result<Publisher>> {
  return result((await api.put('/api/social/publisher', change)) as Reply<{ publisher: Publisher }>, (x) => x.publisher, 'Could not save it.');
}

/** `acknowledge`: the person saw autopilot's one-line warning (backend publisher/settings.ts needs it to turn autopilot on). */
export async function savePublisherAccount(accountId: string, change: Partial<Pick<PublisherAccount, 'mode' | 'autoThreshold' | 'dailyCap' | 'weeklyCap' | 'madeForKids'>> & { acknowledge?: boolean }): Promise<Result<Publisher>> {
  return result((await api.put(`/api/social/publisher/accounts/${encodeURIComponent(accountId)}`, change)) as Reply<{ publisher: Publisher }>, (x) => x.publisher, 'Could not save the account.');
}

export async function pausePublisher(paused: boolean): Promise<Result<Publisher>> {
  return result((await api.post('/api/social/publisher/pause', { paused })) as Reply<{ publisher: Publisher }>, (x) => x.publisher, 'Could not change it.');
}

export async function runPublisher(): Promise<Result<number>> {
  return result((await api.post('/api/social/publisher/run')) as Reply<{ queued: number }>, (x) => x.queued, 'Could not start a run.');
}

export async function listDrafts(status?: DraftStatus): Promise<Result<Draft[]>> {
  return result((await api.get(`/api/social/publisher/drafts${status ? `?status=${status}` : ''}`)) as Reply<{ drafts: Draft[] }>, (x) => x.drafts, 'Could not load drafts.');
}

export async function approveDraft(id: string, fields?: Record<string, unknown>): Promise<Result<Draft>> {
  return result((await api.post(`/api/social/publisher/drafts/${encodeURIComponent(id)}/approve`, fields ? { fields } : {})) as Reply<{ draft: Draft }>, (x) => x.draft, 'Could not approve it.');
}

export async function editDraft(id: string, fields: Record<string, unknown>): Promise<Result<Draft>> {
  return result((await api.patch(`/api/social/publisher/drafts/${encodeURIComponent(id)}`, { fields })) as Reply<{ draft: Draft }>, (x) => x.draft, 'Could not save the words.');
}

export async function rejectDraft(id: string): Promise<Result<Draft>> {
  return result((await api.post(`/api/social/publisher/drafts/${encodeURIComponent(id)}/reject`)) as Reply<{ draft: Draft }>, (x) => x.draft, 'Could not reject it.');
}

export async function getPublisherLog(limit = 50): Promise<Result<LogLine[]>> {
  return result((await api.get(`/api/social/publisher/log?limit=${limit}`)) as Reply<{ log: LogLine[] }>, (x) => x.log, 'Could not load the activity.');
}
