import { asRecord, asString, jsonOf, SocialError, type Http } from '../social/types';
import type { EngageAdapter, FetchedComment } from './types';

/**
 * Instagram and Facebook comments over the Graph API (plain REST), registered
 * in services/engage/platforms.ts over social-meta's accounts (`externalId`
 * = IG user id / Page id, the Page token) with instagram_manage_comments (IG)
 * and pages_read_user_content + pages_manage_engagement (FB) under the
 * 'engage' purpose (oauth.ts, metaOAuth.ts META_ENGAGE_SCOPES). Meta pushes comments by webhook (fields `comments` / `feed`); until
 * that endpoint exists these adapters poll each Cue post (`listsBy: 'post'`).
 *
 * Graph API calls are not counted in daily units like YouTube; Meta limits
 * by call rate per app and account (Business Use Case limits), so costs are 0
 * and the poll interval is the guard.
 */

export const GRAPH = 'https://graph.facebook.com/v21.0';

async function call(http: Http, url: string, init?: RequestInit): Promise<{ status: number; body: unknown }> {
  try {
    const res = await http(url, init);
    return { status: res.status, body: await jsonOf(res) };
  } catch {
    throw new SocialError('transient', 'Meta did not answer. Cue will try again.');
  }
}

/**
 * Graph errors in plain words. A comment deleted on the platform answers code
 * 100 with subcode 33 ("Object ... does not exist") or a 404: said as gone,
 * never as a generic refusal.
 */
export function graphFailure(status: number, body: unknown, name = 'Meta'): SocialError {
  const err = asRecord(asRecord(body).error);
  const code = Number(err.code) || 0;
  const msg = asString(err.message);
  if (status === 404 || (code === 100 && Number(err.error_subcode) === 33)) return new SocialError('fatal', `That comment is gone on ${name}.`, status, String(code));
  if (code === 190 || status === 401) return new SocialError('reconnect', 'Cue no longer has access to this account. Reconnect it in Settings > Publishing accounts.', status, String(code));
  if (code === 4 || code === 17 || code === 32 || code === 613 || status === 429) return new SocialError('transient', 'Meta asked Cue to slow down. Cue will try again later.', status, String(code));
  if (status >= 500 || status === 0) return new SocialError('transient', 'Meta did not answer. Cue will try again.', status, String(code));
  if (code === 10 || code === 200) return new SocialError('reconnect', 'Cue needs permission to answer comments. Allow it in Settings > Publishing accounts.', status, String(code));
  return new SocialError('fatal', msg ? `Meta refused: ${msg}` : 'Meta refused.', status, String(code));
}

const form = (fields: Record<string, string>, token: string): RequestInit => ({
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...fields, access_token: token }).toString(),
});

type Flavour = { platform: 'instagram' | 'facebook'; name: string; text: string; time: string; replies: string; fields: string };
const IG: Flavour = { platform: 'instagram', name: 'Instagram', text: 'text', time: 'timestamp', replies: 'replies', fields: 'id,text,timestamp,username,from{id,username},replies{id,text,from{id}}' };
const FB: Flavour = { platform: 'facebook', name: 'Facebook', text: 'message', time: 'created_time', replies: 'comments', fields: 'id,message,created_time,from{id,name},comments{id,message,from{id}}' };

function toComment(f: Flavour, item: unknown, mediaId: string, ownerId: string): FetchedComment | null {
  const c = asRecord(item);
  const from = asRecord(c.from);
  const authorId = asString(from.id);
  const id = asString(c.id);
  if (!id || authorId === ownerId) return null;
  const replies = asRecord(c[f.replies]).data;
  const ownerReplies = (Array.isArray(replies) ? replies : [])
    .map(asRecord).filter((r) => asString(asRecord(r.from).id) === ownerId).map((r) => asString(r[f.text])).filter(Boolean);
  return {
    externalId: id, threadId: id, remoteVideoId: mediaId,
    author: { handle: (asString(c.username) || asString(from.username) || asString(from.name)).slice(0, 100), platformId: authorId },
    text: asString(c[f.text]).slice(0, 10_000), writtenAt: new Date(asString(c[f.time]) || Date.now()), ownerReplies,
  };
}

function metaAdapter(f: Flavour): EngageAdapter {
  return {
    platform: f.platform,
    costs: { list: 0, reply: 0, hide: 0, findReply: 0 },
    listsBy: 'post',
    async list(http, token, x) {
      if (!x.mediaId) return { comments: [], units: 0 };
      const q = new URLSearchParams({ fields: f.fields, limit: '50', access_token: token });
      if (x.pageToken) q.set('after', x.pageToken);
      const r = await call(http, `${GRAPH}/${encodeURIComponent(x.mediaId)}/comments?${q.toString()}`);
      if (r.status !== 200) throw graphFailure(r.status, r.body, f.name);
      const data = asRecord(r.body).data;
      const comments = (Array.isArray(data) ? data : []).map((i) => toComment(f, i, x.mediaId ?? '', x.ownerId)).filter((c): c is FetchedComment => c !== null);
      const after = asString(asRecord(asRecord(asRecord(r.body).paging).cursors).after);
      const hasNext = Boolean(asString(asRecord(asRecord(r.body).paging).next));
      return { comments, nextPage: hasNext && after ? after : undefined, units: 0 };
    },
    async reply(http, token, threadId, text) {
      const path = f.platform === 'instagram' ? 'replies' : 'comments';
      const r = await call(http, `${GRAPH}/${encodeURIComponent(threadId)}/${path}`, form({ message: text }, token));
      if (r.status !== 200) throw graphFailure(r.status, r.body, f.name);
      const id = asString(asRecord(r.body).id);
      if (!id) throw new SocialError('transient', 'Meta did not confirm the reply. Cue will check before trying again.');
      return { remoteId: id };
    },
    async findOwnReply(http, token, threadId, ownerId, text) {
      const path = f.platform === 'instagram' ? 'replies' : 'comments';
      const q = new URLSearchParams({ fields: `id,${f.text},from{id}`, limit: '100', access_token: token });
      const r = await call(http, `${GRAPH}/${encodeURIComponent(threadId)}/${path}?${q.toString()}`);
      if (r.status !== 200) throw graphFailure(r.status, r.body, f.name);
      const data = asRecord(r.body).data;
      const mine = (Array.isArray(data) ? data : []).map(asRecord).find((d) => asString(asRecord(d.from).id) === ownerId && asString(d[f.text]).trim() === text.trim());
      return mine ? asString(mine.id) || null : null;
    },
    async hide(http, token, commentId) {
      const field: Record<string, string> = f.platform === 'instagram' ? { hide: 'true' } : { is_hidden: 'true' };
      const r = await call(http, `${GRAPH}/${encodeURIComponent(commentId)}`, form(field, token));
      if (r.status !== 200) throw graphFailure(r.status, r.body, f.name);
    },
  };
}

export const instagramComments = metaAdapter(IG);
export const facebookComments = metaAdapter(FB);
