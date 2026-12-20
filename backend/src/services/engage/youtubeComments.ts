import { YT_API, youtubeFailure } from '../social/youtubeApi';
import { asRecord, asString, jsonOf, SocialError, type Http } from '../social/types';
import type { EngageAdapter, FetchedComment, ListPage } from './types';

/**
 * YouTube comments over the Data API v3 (needs youtube.force-ssl):
 *
 * - commentThreads.list allThreadsRelatedToChannelId, order=time, 100 a page:
 *   1 unit a page and it covers every video on the channel, so one poll of a
 *   channel costs 1 unit when nothing is new.
 * - comments.insert (reply under a top-level comment): 50 units.
 * - comments.list parentId (check for our own reply before sending again): 1 unit.
 * - comments.setModerationStatus heldForReview (hide; the creator can publish
 *   it again from YouTube Studio): 50 units.
 *
 * YouTube has no webhook for comments (its PubSubHubbub feed covers new
 * videos only), so the Engager polls. Units are counted in the same daily
 * budget as uploads (services/engage/budget.ts).
 */

export const YT_COMMENT_UNITS = { list: 1, reply: 50, hide: 50, findReply: 1 } as const;

async function call(http: Http, url: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
  try {
    const res = await http(url, init);
    return { status: res.status, body: await jsonOf(res) };
  } catch {
    throw new SocialError('transient', 'YouTube did not answer. Cue will try again.');
  }
}

const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

/**
 * YouTube's reasons turned into plain words for comment calls. A 404 or 410
 * is checked first: youtubeFailure reads it as an upload session that ended
 * ('expired', "The upload session ended"), which made a reply to a deleted
 * comment say so. On a reply, lookup or hide it means the comment is gone;
 * on the channel list, the channel's comments could not be found.
 */
export function commentFailure(status: number, body: unknown, on: 'comment' | 'list' = 'comment'): SocialError {
  if (status === 404 || status === 410) {
    const errors = asRecord(asRecord(body).error).errors;
    const reason = asString(asRecord(Array.isArray(errors) ? errors[0] : undefined).reason);
    return new SocialError('fatal', on === 'comment' ? 'That comment is gone on YouTube.' : "YouTube could not find this channel's comments.", status, reason || undefined);
  }
  const f = youtubeFailure(status, body);
  if (f.kind !== 'fatal') return f;
  if (f.reason === 'commentsDisabled') return new SocialError('fatal', 'Comments are turned off on this video.', status, f.reason);
  if (f.reason === 'insufficientPermissions' || f.reason === 'forbidden' || status === 403) {
    return new SocialError('reconnect', 'Cue needs permission to answer comments. Allow it in Settings > Publishing accounts.', status, f.reason);
  }
  return f;
}

function snippetOf(item: unknown): Record<string, unknown> {
  return asRecord(asRecord(item).snippet);
}

function threadToComment(item: unknown, ownerId: string): FetchedComment | null {
  const thread = asRecord(item);
  const top = asRecord(snippetOf(thread).topLevelComment);
  const s = snippetOf(top);
  const id = asString(top.id);
  const video = asString(s.videoId) || asString(snippetOf(thread).videoId);
  const authorId = asString(asRecord(s.authorChannelId).value);
  if (!id || !video || authorId === ownerId) return null;
  const replies = asRecord(thread.replies).comments;
  const ownerReplies = (Array.isArray(replies) ? replies : [])
    .map(snippetOf)
    .filter((r) => asString(asRecord(r.authorChannelId).value) === ownerId)
    .map((r) => asString(r.textOriginal) || asString(r.textDisplay))
    .filter(Boolean);
  return {
    externalId: id, threadId: id, remoteVideoId: video,
    author: { handle: asString(s.authorDisplayName).slice(0, 100), platformId: authorId },
    text: (asString(s.textOriginal) || asString(s.textDisplay)).slice(0, 10_000),
    writtenAt: new Date(asString(s.publishedAt) || Date.now()),
    ownerReplies,
  };
}

export const youtubeComments: EngageAdapter = {
  platform: 'youtube',
  costs: YT_COMMENT_UNITS,
  listsBy: 'channel',

  async list(http, token, x): Promise<ListPage> {
    const q = new URLSearchParams({ part: 'snippet,replies', allThreadsRelatedToChannelId: x.ownerId, order: 'time', maxResults: '100', textFormat: 'plainText' });
    if (x.pageToken) q.set('pageToken', x.pageToken);
    const r = await call(http, `${YT_API}/commentThreads?${q.toString()}`, { headers: bearer(token) });
    if (r.status !== 200) throw commentFailure(r.status, r.body, 'list');
    const items = asRecord(r.body).items;
    const comments = (Array.isArray(items) ? items : []).map((i) => threadToComment(i, x.ownerId)).filter((c): c is FetchedComment => c !== null);
    return { comments, nextPage: asString(asRecord(r.body).nextPageToken) || undefined, units: YT_COMMENT_UNITS.list };
  },

  async reply(http, token, threadId, text) {
    const r = await call(http, `${YT_API}/comments?part=snippet`, {
      method: 'POST', headers: { ...bearer(token), 'content-type': 'application/json' },
      body: JSON.stringify({ snippet: { parentId: threadId, textOriginal: text } }),
    });
    if (r.status !== 200) throw commentFailure(r.status, r.body);
    const id = asString(asRecord(r.body).id);
    if (!id) throw new SocialError('transient', 'YouTube did not confirm the reply. Cue will check before trying again.');
    return { remoteId: id };
  },

  async findOwnReply(http, token, threadId, ownerId, text) {
    const q = new URLSearchParams({ part: 'snippet', parentId: threadId, maxResults: '100', textFormat: 'plainText' });
    const r = await call(http, `${YT_API}/comments?${q.toString()}`, { headers: bearer(token) });
    if (r.status !== 200) throw commentFailure(r.status, r.body);
    const items = asRecord(r.body).items;
    const mine = (Array.isArray(items) ? items : []).find((i) => {
      const s = snippetOf(i);
      return asString(asRecord(s.authorChannelId).value) === ownerId && (asString(s.textOriginal) || asString(s.textDisplay)).trim() === text.trim();
    });
    return mine ? asString(asRecord(mine).id) || null : null;
  },

  async hide(http, token, commentId) {
    const q = new URLSearchParams({ id: commentId, moderationStatus: 'heldForReview' });
    const r = await call(http, `${YT_API}/comments/setModerationStatus?${q.toString()}`, { method: 'POST', headers: bearer(token) });
    if (r.status !== 204 && r.status !== 200) throw commentFailure(r.status, r.body);
  },
};
