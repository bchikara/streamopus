import { env } from '../../config/env';
import type { ISupportThread } from '../../models/SupportThread';
import { logger } from '../../utils/logger';
import { appUrl } from '../email/links';
import { contextLines } from './supportRules';
import { webhookSignature } from './staffRules';

/**
 * Optional hand-off to an outside help desk (Plain, Front, Help Scout or
 * Intercom through their webhook or a Zapier/Make hook). Off unless both
 * SUPPORT_HELPDESK_WEBHOOK_URL and SUPPORT_HELPDESK_SECRET are set; then each
 * new thread and each message is POSTed as JSON, signed with
 * X-Cue-Signature: sha256=<hmac of the body>. Cue's own inbox stays the
 * source of truth; replies made in the outside tool come back through the
 * reply-by-email address or the X-Support-Key route. Never throws, 5 s cap.
 */

export type HelpdeskEvent = 'thread.created' | 'message.person' | 'message.team';

export const helpdeskOn = (): boolean => !!env.SUPPORT_HELPDESK_WEBHOOK_URL && !!env.SUPPORT_HELPDESK_SECRET;

export function helpdeskPayload(event: HelpdeskEvent, thread: ISupportThread, who: string): Record<string, unknown> {
  const last = thread.messages[thread.messages.length - 1];
  return {
    event,
    threadId: String(thread._id),
    status: thread.status,
    role: thread.role,
    from: { name: who, ...(thread.replyEmail ? { email: thread.replyEmail } : {}) },
    message: last ? { from: last.from, body: last.body, at: new Date(last.createdAt).toISOString() } : null,
    ...(event === 'thread.created' ? { diagnostics: contextLines(thread.context) } : {}),
    link: appUrl(`/support/inbox?thread=${String(thread._id)}`),
  };
}

export async function forwardToHelpdesk(event: HelpdeskEvent, thread: ISupportThread, who: string): Promise<boolean> {
  if (!helpdeskOn()) return false;
  const body = JSON.stringify(helpdeskPayload(event, thread, who));
  try {
    const r = await fetch(env.SUPPORT_HELPDESK_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Cue-Signature': webhookSignature(body, env.SUPPORT_HELPDESK_SECRET), 'User-Agent': 'Cue-Support/1' },
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) logger.warn('Help desk webhook refused', { status: r.status, event });
    return r.ok;
  } catch (error) {
    logger.warn('Help desk webhook not reached', { event, error: (error as Error).message });
    return false;
  }
}
