import { asRecord, asString } from '../types';
import { nextNumber, onReset, reply, type Req } from './fakeState';

/**
 * Fake YouTube comments (SOCIAL_STUB only), for the Engager's send path
 * (services/engage/youtubeComments.ts):
 * - comments.insert (POST /youtube/v3/comments?part=snippet): a reply under
 *   `snippet.parentId`, written as the stub channel. A parent id containing
 *   "gone" answers 404 commentNotFound (a comment deleted on YouTube).
 * - comments.list parentId=: the replies held for that comment (the
 *   own-reply lookup before a second send).
 * - commentThreads.list: no threads (the inbox is seeded straight into the
 *   database by checks and e2e), so polling does not fail.
 * - comments.setModerationStatus: 204.
 * `stubCommentReplies` lets checks and e2e read what was posted.
 */

export interface StubReply { id: string; parentId: string; text: string; authorChannelId: string }

const replies: StubReply[] = [];
onReset(() => { replies.length = 0; });

export const stubCommentReplies = (parentId?: string): StubReply[] => replies.filter((r) => !parentId || r.parentId === parentId).map((r) => ({ ...r }));

const notFoundComment = () => reply(404, { error: { code: 404, message: 'The comment was not found.', errors: [{ reason: 'commentNotFound' }] } });

const item = (r: StubReply) => ({
  kind: 'youtube#comment', id: r.id,
  snippet: { parentId: r.parentId, textOriginal: r.text, textDisplay: r.text, authorChannelId: { value: r.authorChannelId } },
});

function insert(req: Req, ownId: string): Response {
  const s = asRecord(req.json.snippet);
  const parentId = asString(s.parentId);
  const text = asString(s.textOriginal);
  if (!parentId || !text) return reply(400, { error: { code: 400, message: 'parentId and textOriginal are required.', errors: [{ reason: 'invalidCommentMetadata' }] } });
  if (parentId.includes('gone')) return notFoundComment();
  const r: StubReply = { id: `stubreply${nextNumber()}`, parentId, text, authorChannelId: ownId };
  replies.push(r);
  return reply(200, item(r));
}

/** YouTube comment calls on www.googleapis.com; null = not a comment call. */
export function youtubeComments(req: Req, ownId: string): Response | null {
  const p = req.path;
  if (req.method === 'POST' && p === '/youtube/v3/comments') return insert(req, ownId);
  if (req.method === 'GET' && p === '/youtube/v3/comments') {
    const parentId = req.url.searchParams.get('parentId') ?? '';
    if (parentId.includes('gone')) return notFoundComment();
    return reply(200, { kind: 'youtube#commentListResponse', items: replies.filter((r) => r.parentId === parentId).map(item) });
  }
  if (req.method === 'GET' && p === '/youtube/v3/commentThreads') return reply(200, { kind: 'youtube#commentThreadListResponse', items: [] });
  if (req.method === 'POST' && p === '/youtube/v3/comments/setModerationStatus') return reply(204);
  return null;
}
