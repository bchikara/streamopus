import { env } from '../../config/env';
import type { ISupportThread } from '../../models/SupportThread';
import { sendEmail } from '../emailService';
import { esc } from '../inviteEmail';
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

function apiBase(): string {
  return (env.SUPPORT_API_URL || `${env.USE_HTTPS ? 'https' : 'http'}://localhost:${env.PORT}`).replace(/\/+$/, '');
}

function teamEmail(thread: ISupportThread, isNew: boolean, who: string): { subject: string; html: string; text: string } {
  const id = String(thread._id);
  const last = thread.messages[thread.messages.length - 1];
  const link = `${apiBase()}/api/support/internal/threads/${id}`;
  const curl = `curl -X POST ${link}/replies -H 'X-Support-Key: $SUPPORT_REPLY_KEY' -H 'Content-Type: application/json' -d '{"body":"..."}'`;
  const lines = contextLines(thread.context);
  const reply = thread.replyEmail ? `They also get replies at ${thread.replyEmail}.` : 'No email to reply to: they see the reply in Cue only.';
  const subject = `[Cue support] ${isNew ? 'New' : 'Follow-up'} from ${who} (${thread.role})`;
  const text = [
    `${who} (${thread.role}) wrote:`, '', last?.body ?? '', '', 'Diagnostics:', ...lines.map((l) => `  ${l}`), '',
    reply, `Thread ${id}: ${link}`, `Reply (shows live in their tab): ${curl}`,
  ].join('\n');
  const html = `<p><strong>${esc(who)}</strong> (${esc(thread.role)}) wrote:</p>
<p style="white-space:pre-wrap;border-left:3px solid #C7F000;padding-left:10px">${esc(last?.body ?? '')}</p>
<p><strong>Diagnostics</strong></p><ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>
<p>${esc(reply)}</p>
<p>Thread <a href="${esc(link)}">${esc(id)}</a> (needs the X-Support-Key header).</p>
<p>Reply so it shows live in their tab:<br><code>${esc(curl)}</code></p>`;
  return { subject, html, text };
}

/** Emails the team about a new thread or a follow-up. Returns true when an email was written or sent. */
export async function notifyTeam(thread: ISupportThread, isNew: boolean, who: string): Promise<boolean> {
  if (!env.SUPPORT_EMAIL) {
    logger.info('Support message stored (SUPPORT_EMAIL not set, no email)', { threadId: String(thread._id), isNew });
    return false;
  }
  try {
    const mail = teamEmail(thread, isNew, who);
    await sendEmail({ to: env.SUPPORT_EMAIL, ...(thread.replyEmail ? { replyTo: thread.replyEmail } : {}), ...mail });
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
  const text = `The Cue team replied:\n\n${message.body}\n\nOpen Cue and choose "Chat with support" to see the conversation or answer.`;
  const html = `<p>The Cue team replied:</p><p style="white-space:pre-wrap;border-left:3px solid #C7F000;padding-left:10px">${esc(message.body)}</p>
<p style="color:#4A4E55">Open Cue and choose "Chat with support" to see the conversation or answer.</p>`;
  try {
    await sendEmail({ to: thread.replyEmail, subject: 'Cue support replied', html, text, ...(env.SUPPORT_EMAIL ? { replyTo: env.SUPPORT_EMAIL } : {}) });
  } catch (error) {
    logger.warn('Support reply email not sent', { threadId: view.id, error: (error as Error).message });
  }
}
