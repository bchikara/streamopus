import { env } from '../../config/env';
import type { ISupportThread } from '../../models/SupportThread';
import { sendEmail } from '../emailService';
import { apiBase, appUrl } from '../email/links';
import type { RenderedEmail } from '../email/layout';
import { supportReplyMail, supportTeamMail } from '../email/templates/support';
import { socketRef } from '../socketRef';
import { logger } from '../../utils/logger';
import { contextLines } from './supportRules';
import { threadView } from './supportThreads';
import { forwardToHelpdesk } from './helpdesk';
import { inboundReplyTo, staffInboxOn } from './supportStaff';

/**
 * Getting support messages where they need to go. To the Cue team: an email
 * to SUPPORT_EMAIL (outbox in dev) with the message, the diagnostics and how
 * to reply; with no SUPPORT_EMAIL it is only logged. To the person: the
 * team's reply over their socket room (user:<id>, event support:reply) and,
 * when they have a real address, by email. Never throws: a mail outage must
 * not lose the message, which is already stored. With the staff inbox on
 * (SUPPORT_STAFF_IDS) the team's email links to it; without, it shows the
 * X-Support-Key curl command. With inbound mail set up, the person's reply
 * email goes to a signed per-thread address and lands back in the thread.
 */

function teamEmail(thread: ISupportThread, isNew: boolean, who: string): RenderedEmail {
  const id = String(thread._id);
  const last = thread.messages[thread.messages.length - 1];
  const common = { who, role: thread.role, isNew, body: last?.body ?? '', diagnostics: contextLines(thread.context), replyEmail: thread.replyEmail, threadId: id };
  if (staffInboxOn()) return supportTeamMail({ ...common, inboxLink: appUrl(`/support/inbox?thread=${id}`) });
  const link = `${apiBase()}/api/support/internal/threads/${id}`;
  const command = `curl -X POST ${link}/replies -H 'X-Support-Key: $SUPPORT_REPLY_KEY' -H 'Content-Type: application/json' -d '{"body":"..."}'`;
  return supportTeamMail({ ...common, threadLink: link, replyCommand: command });
}

/** Every person message also goes to the outside help desk when one is set up (no batching there). */
export function forwardPersonMessage(thread: ISupportThread, isNew: boolean, who: string): Promise<boolean> {
  return forwardToHelpdesk(isNew ? 'thread.created' : 'message.person', thread, who);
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
  void forwardToHelpdesk('message.team', thread, 'Cue team');
  if (!thread.replyEmail || !message) return;
  const replyTo = inboundReplyTo(view.id);
  try {
    await sendEmail({
      kind: 'support_reply', to: thread.replyEmail, ...(replyTo ? { replyTo } : {}),
      ...supportReplyMail({ body: message.body, closed: thread.status === 'closed', link: appUrl('/dashboard?support=open'), inbound: !!replyTo }),
    });
  } catch (error) {
    logger.warn('Support reply email not sent', { threadId: view.id, error: (error as Error).message });
  }
}
