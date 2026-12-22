import { commentFor, InboxError } from './inbox';
import { sendReply, type SendDeps } from './send';

/**
 * Sending a group of replies the person approved in one go (Ask Cue's
 * comments_send_replies approval card; the same rules as the inbox's bulk
 * send, frontend lib/engage/bulk.ts). Each reply goes through the one-reply
 * path (sendReply: exactly-once claim, the platform's quota), one after
 * another, as the person. Spam and abuse are never answered. A refusal that
 * would refuse every later reply too (the platform's daily quota) stops the
 * rest. The answer's status tells a retry what is safe: a platform or
 * "already on its way" failure is 502 (try again: sent ones answer
 * `already`), else 200 when anything went out.
 */

export const MAX_GROUP = 20;
const NEVER = ['spam', 'abuse'];

export interface GroupItem { commentId: string; text: string }
export type ItemState = 'sent' | 'already' | 'failed' | 'not-sent';
export interface GroupResult { commentId: string; state: ItemState; code?: string; message?: string }

/** The group as asked, or why not: 1 to MAX_GROUP distinct comment ids, each with text. */
export function readGroup(raw: unknown): GroupItem[] | string {
  const list = (raw && typeof raw === 'object' ? (raw as { replies?: unknown }).replies : null);
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_GROUP) return `Send 1 to ${MAX_GROUP} replies.`;
  const out: GroupItem[] = [];
  for (const r of list) {
    const x = (r && typeof r === 'object' ? r : {}) as { commentId?: unknown; text?: unknown };
    if (typeof x.commentId !== 'string' || typeof x.text !== 'string') return 'Each reply needs a comment and its text.';
    if (out.some((o) => o.commentId === x.commentId)) return 'A comment is in the group twice.';
    out.push({ commentId: x.commentId, text: x.text });
  }
  return out;
}

async function one(userId: string, item: GroupItem, deps: SendDeps): Promise<GroupResult> {
  try {
    const c = await commentFor(userId, item.commentId);
    if (NEVER.includes(c.category)) return { commentId: item.commentId, state: 'not-sent', code: 'category', message: 'Spam and abuse are not answered.' };
    const send = await sendReply(String(c._id), item.text, { mode: 'person', userId }, deps);
    if (send.ok) return { commentId: item.commentId, state: send.already ? 'already' : 'sent' };
    return { commentId: item.commentId, state: 'failed', code: send.code, message: send.message };
  } catch (error) {
    if (error instanceof InboxError) return { commentId: item.commentId, state: 'failed', code: error.status === 404 ? 'not-found' : 'forbidden', message: error.message };
    throw error;
  }
}

/** Sends the group; returns each one's result and the HTTP status the batch answers with. */
export async function sendMany(userId: string, items: GroupItem[], deps: SendDeps): Promise<{ status: number; results: GroupResult[]; message: string }> {
  const results: GroupResult[] = [];
  let stop: string | null = null;
  for (const item of items) {
    if (stop) { results.push({ commentId: item.commentId, state: 'not-sent', code: 'quota', message: stop }); continue; }
    const r = await one(userId, item, deps);
    if (r.code === 'quota') stop = r.message ?? 'The platform allowance for today is used up.';
    results.push(r);
  }
  const done = results.filter((r) => r.state === 'sent' || r.state === 'already').length;
  const retry = results.some((r) => r.code === 'platform' || r.code === 'busy');
  const status = retry ? 502 : done > 0 ? 200 : stop ? 429 : 409;
  const message = done === items.length ? `Sent ${done} ${done === 1 ? 'reply' : 'replies'}.` : `Sent ${done} of ${items.length}. ${results.find((r) => r.message && r.state !== 'sent')?.message ?? ''}`.trim();
  return { status, results, message };
}
