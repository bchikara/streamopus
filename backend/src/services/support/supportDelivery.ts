import { env } from '../../config/env';
import type { ISupportThread } from '../../models/SupportThread';
import { sendEmail } from '../emailService';
import { apiBase } from '../email/links';
import type { RenderedEmail } from '../email/layout';
import { supportReplyMail, supportTeamMail } from '../email/templates/support';
import { socketRef } from '../socketRef';
import { logger } from '../../utils/logger';
import { contextLines } from './supportRules';
import { threadView } from './supportThreads';

/**
 * Getting support messages where they need to go. To the Cue team: an email
 * to SUPPORT_EMAIL (outbox in dev) with the message, the diagnostics and how
 * to reply; with no SUPPORT_EMAIL it is only logged. To the person: the
 * team's reply over their socket room (user:<id>, event support:reply) and,
 * when they have a real address, by email. Never throws: a mail outage must
 * not lose the message, which is already stored.
 */

function teamEmail(thread: ISupportThread, isNew: boolean, who: string): RenderedEmail {
  const id = String(thread._id);
  const last = thread.messages[thread.messages.length - 1];
  const link = `${apiBase()}/api/support/internal/threads/${id}`;
  const command = `curl -X POST ${link}/replies -H 'X-Support-Key: $SUPPORT_REPLY_KEY' -H 'Content-Type: application/json' -d '{"body":"..."}'`;
  return supportTeamMail({
    who, role: thread.role, isNew, body: last?.body ?? '', diagnostics: contextLines(thread.context),
    replyEmail: thread.replyEmail, threadId: id, threadLink: link, replyCommand: command,
  });
}

/** Emails the team about a new thread or a follow-up. Returns true when an email was written or sent. */
export async function notifyTeam(thread: ISupportThread, isNew: boolean, who: string): Promise<boolean> {
  if (!env.SUPPORT_EMAIL) {
    logger.info('Support message stored (SUPPORT_EMAIL not set, no email)', { threadId: String(thread._id), isNew });
    return false;
  }
  try {
    const mail = teamEmail(thread, isNew, who);
    await sendEmail({ kind: 'support_team', to: env.SUPPORT_EMAIL, ...(thread.replyEmail ? { replyTo: thread.replyEmail } : {}), ...mail });
    return true;
  } catch (error) {
    logger.warn('Support email to the team not sent', { threadId: String(thread._id), error: (error as Error).message });
    return false;
  }
}

/** The team's reply: live to every open tab of theirs, and by email when they have an address. */
export async function deliverTeamReply(thread: ISupportThread): Promise<void> {
  const view = threadView(thread);
  const message = view.messages[view.messages.length - 1];
  socketRef()?.to(`user:${String(thread.userId)}`).emit('support:reply', { threadId: view.id, message, thread: view });
  if (!thread.replyEmail || !message) return;
  try {
    await sendEmail({ kind: 'support_reply', to: thread.replyEmail, ...supportReplyMail({ body: message.body }) });
  } catch (error) {
    logger.warn('Support reply email not sent', { threadId: view.id, error: (error as Error).message });
  }
}
