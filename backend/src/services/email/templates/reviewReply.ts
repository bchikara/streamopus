import { renderEmail, type RenderedEmail } from '../layout';

/** A reply to a review-link reviewer's comment (services/review/replyEmail.ts): who, on what, the reply's first words, a link to the thread. */
const excerpt = (body: string) => (body.length > 140 ? `${body.slice(0, 137)}...` : body);

export function replyMail(o: { who: string; what: string; reply: string; url: string }): RenderedEmail {
  return renderEmail(`${o.who} replied to your comment on ${o.what}`, {
    preheader: excerpt(o.reply), heading: `${o.who} replied on ${o.what}`, quote: excerpt(o.reply),
    button: { label: 'Open the thread', href: o.url },
    footer: { why: 'You got this because you asked to hear about replies to your comments on this review link. Stop any time.', manage: { label: 'Stop these emails', href: o.url } },
  });
}

/**
 * Confirming an address for reply emails (double opt-in): one button, and
 * nothing about the work itself, so an address typed by someone else learns
 * nothing from it. The link works once, for a day.
 */
export function confirmMail(o: { url: string; stopUrl: string }): RenderedEmail {
  return renderEmail('Confirm your email for review replies', {
    preheader: 'Someone asked Cue to email this address when people reply to their review comments.',
    heading: 'Confirm your email',
    paragraphs: ['Someone asked Cue to email this address when people reply to their comments on a review link. If it was you, confirm below. If not, ignore this email and nothing will be sent.'],
    button: { label: 'Confirm my email', href: o.url },
    footer: { why: 'Sent by Cue because this address was entered on a review page. The link works once, for a day.', manage: { label: "Didn't ask for this? Stop these emails", href: o.stopUrl } },
  });
}
