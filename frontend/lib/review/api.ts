import { api } from '@/lib/api';
import { API_BASE_URL } from '@/lib/api-config';
import type { LinkApproval } from '@/lib/approvals/api';
import type { Shape } from './annotations';
import type { Abilities, CommentSet, Moment, Person, ReviewComment, ShareAccess, ShareLinkView } from './types';

/**
 * REST for review comments and links. Owner: /api/comments and /api/shares
 * (signed in). Anyone with a link: /api/review/:token (no account needed;
 * the browser's reviewer key goes in X-Reviewer-Key, lib/review/reviewer.ts).
 */

export type Failure = { error: string; status: number };
type Body = Record<string, unknown> & { success?: boolean; message?: string; status?: number };

/** The stream a comment list is for: a take of the owner's, or an edit of theirs. */
export type StreamRef = { take: string } | { edit: string };

function asSet(b: Body): CommentSet | null {
  if (!Array.isArray(b.comments)) return null;
  const can = (b.can ?? {}) as Partial<Abilities>;
  return { comments: b.comments as ReviewComment[], people: Array.isArray(b.people) ? (b.people as Person[]) : [], can: { comment: can.comment === true, resolveAny: can.resolveAny === true, manageLinks: can.manageLinks === true } };
}

const fail = (b: Body, fallback: string): Failure => ({ error: typeof b.message === 'string' && b.message ? b.message : fallback, status: typeof b.status === 'number' ? b.status : 0 });
const query = (s: StreamRef) => ('take' in s ? `take=${encodeURIComponent(s.take)}` : `edit=${encodeURIComponent(s.edit)}`);

async function ownerCall(p: Promise<unknown>, fallback: string): Promise<CommentSet | Failure> {
  const b = (await p) as Body;
  const set = b.success !== false ? asSet(b) : null;
  return set ?? fail(b, fallback);
}

export const ownerComments = {
  list: (s: StreamRef) => ownerCall(api.get(`/api/comments?${query(s)}`), 'The comments could not be loaded.'),
  post: (s: StreamRef, body: string, where: Moment | { parentId: string }) => ownerCall(api.post('/api/comments', { ...s, body, ...where }), 'The comment was not saved. Try again.'),
  resolve: (id: string, resolved: boolean) => ownerCall(api.patch(`/api/comments/${id}`, { resolved }), 'That did not change. Try again.'),
  edit: (id: string, body: string) => ownerCall(api.patch(`/api/comments/${id}`, { body }), 'That did not change. Try again.'),
  remove: (id: string) => ownerCall(api.delete(`/api/comments/${id}`), 'The comment was not deleted. Try again.'),
};

export const isFailure = (v: unknown): v is Failure => typeof v === 'object' && v !== null && 'error' in v;

// ---- links

export async function listShares(s: StreamRef): Promise<ShareLinkView[] | Failure> {
  const b = (await api.get(`/api/shares?${query(s)}`)) as Body;
  return b.success !== false && Array.isArray(b.shares) ? (b.shares as ShareLinkView[]) : fail(b, 'The links could not be loaded.');
}

export async function makeShare(kind: 'take' | 'export', id: string, access: ShareAccess, expiresInDays: number | null, extra: { password?: string; allowDownload?: boolean; stack?: boolean } = {}): Promise<ShareLinkView | Failure> {
  const b = (await api.post('/api/shares', { kind, id, access, expiresInDays, ...(extra.password ? { password: extra.password } : {}), allowDownload: extra.allowDownload === true, stack: extra.stack === true })) as Body;
  return b.success !== false && b.share ? (b.share as ShareLinkView) : fail(b, 'The link was not made. Try again.');
}

export async function changeShare(id: string, change: { access?: ShareAccess; expiresInDays?: number | null; password?: string | null; allowDownload?: boolean }): Promise<ShareLinkView | Failure> {
  const b = (await api.patch(`/api/shares/${id}`, change)) as Body;
  return b.success !== false && b.share ? (b.share as ShareLinkView) : fail(b, 'The link did not change. Try again.');
}

/** "Add to this link": a later export of the edit joins an unstacked link (owner, or a member who may share from the show). */
export async function addShareVersion(id: string, exportId: string): Promise<ShareLinkView | Failure> {
  const b = (await api.post(`/api/shares/${id}/versions`, { exportId })) as Body;
  return b.success !== false && b.share ? (b.share as ShareLinkView) : fail(b, 'The version was not added. Try again.');
}

export async function revokeShare(id: string): Promise<true | Failure> {
  const b = (await api.delete(`/api/shares/${id}`)) as Body;
  return b.success !== false ? true : fail(b, 'The link was not turned off. Try again.');
}

// ---- the public review page

export interface ReviewInfo extends CommentSet {
  kind: 'take' | 'export'; title: string; duration: number; access: ShareAccess; expiresAt: string | null;
  media: { video?: string; audio?: string }; me: { name: string | null; owner: boolean } | null;
  /** The approval asked for on what is shared, when there is one (backend services/approvals/viaLink.ts). */
  approval: LinkApproval | null;
  /** The owner allowed downloads on this link (collab-link-download-toggle); `downloadUrl` then fetches the file. */
  canDownload: boolean;
  downloadUrl: string;
  /** A stacked link (collab-link-version-stack): every version, newest first, and the one shown. */
  versions: ReviewVersion[];
  version: string | null;
}

export interface ReviewVersion { id: string; name: string; at: string; number: number; latest: boolean }

/** `?v=<exportId>` on a stacked link; nothing on others. */
const withV = (path: string, v?: string | null) => (v ? `${path}${path.includes('?') ? '&' : '?'}v=${encodeURIComponent(v)}` : path);

async function publicCall(token: string, path: string, init: RequestInit, key: string | null, name?: string): Promise<Body> {
  try {
    const res = await fetch(`${API_BASE_URL}/api/review/${encodeURIComponent(token)}${path}`, {
      ...init, credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(key ? { 'X-Reviewer-Key': key } : {}), ...(name ? { 'X-Reviewer-Name': encodeURIComponent(name).slice(0, 200) } : {}) },
    });
    const b = ((await res.json().catch(() => ({}))) ?? {}) as Body;
    return res.ok ? b : { ...b, success: false, status: res.status };
  } catch {
    return { success: false, status: 0, message: 'Cue could not be reached. Check the connection and try again.' };
  }
}

/** Opens the review; `name` (typed earlier in this browser) labels the owner's activity line. */
export async function openReview(token: string, key: string | null, name?: string, v?: string | null): Promise<ReviewInfo | Failure> {
  const b = await publicCall(token, withV('', v), { method: 'GET' }, key, name);
  const set = b.success !== false ? asSet(b) : null;
  if (!set) return fail(b, 'This review could not be opened.');
  const media = (b.media ?? {}) as { video?: string; audio?: string };
  return {
    ...set, kind: b.kind === 'export' ? 'export' : 'take', title: String(b.title ?? 'Review'), duration: Number(b.duration) || 0,
    access: b.access === 'view' ? 'view' : 'comment', expiresAt: typeof b.expiresAt === 'string' ? b.expiresAt : null,
    media: { ...(media.video ? { video: `${API_BASE_URL}${media.video}` } : {}), ...(media.audio ? { audio: `${API_BASE_URL}${media.audio}` } : {}) },
    me: (b.me as ReviewInfo['me']) ?? null,
    approval: (b.approval as LinkApproval | null | undefined) ?? null,
    canDownload: b.canDownload === true,
    downloadUrl: withV(`${API_BASE_URL}/api/review/${encodeURIComponent(token)}/download`, typeof b.version === 'string' ? b.version : null),
    versions: Array.isArray(b.versions) ? (b.versions as ReviewVersion[]) : [],
    version: typeof b.version === 'string' ? b.version : null,
  };
}

async function publicSet(token: string, path: string, init: RequestInit, key: string | null, fallback: string): Promise<CommentSet | Failure> {
  const b = await publicCall(token, path, init, key);
  const set = b.success !== false ? asSet(b) : null;
  return set ?? fail(b, fallback);
}

/**
 * The review page is open (a heartbeat) or closing (`gone`): the editor's presence list shows who is
 * watching (backend services/review/reviewPresence.ts). `keepalive` lets the last one leave with the page.
 */
export async function reviewHere(token: string, key: string | null, name: string, gone = false): Promise<void> {
  await publicCall(token, '/here', { method: 'POST', body: JSON.stringify({ ...(name ? { name } : {}), ...(gone ? { gone: true } : {}) }), keepalive: gone }, key);
}

/** A password-protected link: the right password sets a short pass cookie (backend services/review/linkPassword.ts). */
export async function unlockReview(token: string, password: string): Promise<true | Failure> {
  const b = await publicCall(token, '/unlock', { method: 'POST', body: JSON.stringify({ password }) }, null);
  return b.success !== false ? true : fail(b, 'That did not work. Try again.');
}

/** The player started (once per page load): the owner's link activity says "played". */
export async function reviewViewed(token: string, key: string | null, name: string): Promise<void> {
  await publicCall(token, '/viewed', { method: 'POST', body: JSON.stringify(name ? { name } : {}) }, key);
}

export interface ActivityLine { kind: 'opened' | 'viewed' | 'commented' | 'downloaded' | 'approved' | 'changes_requested'; name: string; signedIn: boolean; at: string }

/** Who opened, played, commented on, downloaded or decided on one of the owner's links. */
export async function shareActivity(id: string): Promise<ActivityLine[] | Failure> {
  const b = (await api.get(`/api/shares/${id}/activity`)) as Body;
  return b.success !== false && Array.isArray(b.activity) ? (b.activity as ActivityLine[]) : fail(b, 'The activity could not be loaded.');
}

/**
 * The file of a link that allows downloads: asked with fetch so the reviewer key goes in X-Reviewer-Key
 * (never the URL) and the owner's activity names who downloaded; answers a 5-minute signed link.
 */
export async function reviewDownload(token: string, key: string | null, name: string, v?: string | null): Promise<{ url: string } | Failure> {
  const b = await publicCall(token, withV('/download?json=1', v), { method: 'GET' }, key, name);
  return b.success !== false && typeof b.url === 'string' ? { url: b.url } : fail(b, 'The download did not start. Try again.');
}

export const reviewComments = {
  /** The comments again, without counting an opening (live push and the slow poll). */
  read: (token: string, key: string | null, v?: string | null) => publicSet(token, withV('/comments', v), { method: 'GET' }, key, 'The comments could not be loaded.'),
  post: (token: string, key: string | null, name: string, body: string, where: (Moment & { shapes?: Shape[] }) | { parentId: string }, v?: string | null) =>
    publicSet(token, withV('/comments', v), { method: 'POST', body: JSON.stringify({ name, body, ...where }) }, key, 'The comment was not saved. Try again.'),
  resolve: (token: string, key: string | null, id: string, resolved: boolean, v?: string | null) =>
    publicSet(token, withV(`/comments/${id}`, v), { method: 'PATCH', body: JSON.stringify({ resolved }) }, key, 'That did not change. Try again.'),
  remove: (token: string, key: string | null, id: string, v?: string | null) =>
    publicSet(token, withV(`/comments/${id}`, v), { method: 'DELETE' }, key, 'The comment was not deleted. Try again.'),
};

/** A link holder approves or asks for changes (only when the maker allowed link holders to decide). */
export async function decideOnLink(token: string, key: string | null, name: string, decision: 'approved' | 'changes_requested', note: string): Promise<LinkApproval | Failure> {
  const b = await publicCall(token, '/approval', { method: 'POST', body: JSON.stringify({ name, decision, note }) }, key);
  return b.success !== false && b.approval ? (b.approval as LinkApproval) : fail(b, 'Your decision was not saved. Try again.');
}
