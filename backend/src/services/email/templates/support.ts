import { renderEmail, type RenderedEmail } from '../layout';

/**
 * Support and contact mail. To the team: the message, the diagnostics and
 * how to answer, with Reply-To set to the person (when they left an address)
 * so a plain reply reaches them. To the person: the team's reply, with
 * Reply-To the support inbox. Everything the person typed is escaped by the
 * layout and quoted, never mixed into Cue's own sentences.
 */

export interface SupportTeamInput {
  who: string;
  role: string;
  isNew: boolean;
  body: string;
  diagnostics: string[];
  replyEmail?: string;
  threadId: string;
  /** Staff inbox link (SUPPORT_STAFF_IDS set). */
  inboxLink?: string;
  /** Without the inbox: the key route and its curl command. */
  threadLink?: string;
  replyCommand?: string;
}

export function supportTeamMail(o: SupportTeamInput): RenderedEmail {
  const reply = o.replyEmail ? `They also get replies at ${o.replyEmail}; replying to this email reaches them directly.` : 'No email to reply to: they see the reply in Cue only.';
  return renderEmail(`${o.isNew ? 'New support message' : 'Support follow-up'} from ${o.who} (${o.role})`, {
    eyebrow: `${o.who} (${o.role}) wrote`,
    heading: o.isNew ? 'New support message' : 'Support follow-up',
    quote: o.body,
    facts: o.diagnostics.map((line) => {
      const i = line.indexOf(':');
      return i > 0 ? [line.slice(0, i), line.slice(i + 1).trim()] : ['Note', line];
    }),
    ...(o.inboxLink
      ? { paragraphs: [reply, 'Answer in the support inbox so the reply shows live in their tab:'], button: { label: 'Open in the inbox', href: o.inboxLink } }
      : { paragraphs: [reply, `Thread ${o.threadId} (needs the X-Support-Key header): ${o.threadLink ?? ''}`, 'Reply so it shows live in their tab:'], code: o.replyCommand }),
    footer: { why: "You got this because this address is Cue's support inbox (SUPPORT_EMAIL)." },
  });
}

export function supportReplyMail(o: { body: string; closed?: boolean; link?: string; inbound?: boolean }): RenderedEmail {
  return renderEmail('Cue support replied', {
    preheader: o.body.slice(0, 120),
    heading: 'The Cue team replied',
    quote: o.body,
    paragraphs: [
      o.inbound ? 'Reply to this email to answer; it lands in the same conversation.' : 'Open Cue and choose "Chat with support" to answer, or reply to this email.',
      o.closed ? 'We marked this as solved. Writing again opens it back up.' : 'Your conversation stays open until it is solved.',
    ],
    ...(o.link ? { button: { label: 'See the conversation', href: o.link } } : {}),
    footer: { why: 'You got this because you asked Cue support for help and left this address for replies.' },
  });
}

export function contactFormMail(o: { name: string; email: string; topic: string; message: string }): RenderedEmail {
  return renderEmail(`Contact form (${o.topic}) from ${o.name}`, {
    heading: `Message from ${o.name}`,
    facts: [['From', `${o.name} <${o.email}>`], ['Topic', o.topic]],
    quote: o.message,
    paragraphs: ['Reply to this email to answer them.'],
    footer: { why: "You got this because this address is Cue's contact inbox (CONTACT_INBOX)." },
  });
}
