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
