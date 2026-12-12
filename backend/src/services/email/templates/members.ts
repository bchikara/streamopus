import { renderEmail, type RenderedEmail } from '../layout';

/**
 * Emails to a creator's members (fans without a Cue account), following the
 * honest-billing rules of Cue's own plans (services/billing/billingEmails.ts):
 * the amount, the date and the one-click way out in every billing email, a
 * reminder before each renewal, and a cancel that says when access ends and
 * that nothing more is charged. The member page link is theirs alone. Pure.
 */

export type MemberMailKind = 'welcome' | 'renewal' | 'cancel_scheduled' | 'ended' | 'link';

export interface MemberMailInput {
  kind: MemberMailKind;
  creator: string;
  tier: string;
  /** "$5.00 a month" style text, "plus any tax" added by the caller when it is an estimate. */
  price: string;
  /** A date in words, e.g. "January 5, 2027". */
  date?: string;
  link: string;
}

const WHY = (creator: string) => `You got this because you are a member of ${creator} on Cue. Emails about your membership and its billing cannot be turned off; cancel the membership to stop them.`;

export function memberMail(o: MemberMailInput): RenderedEmail {
  const footer = { why: WHY(o.creator) };
  switch (o.kind) {
    case 'welcome': return renderEmail(`You're a member of ${o.creator}`, {
      preheader: `${o.tier}, ${o.price}. Your member page is inside.`, heading: `Welcome to ${o.tier}`,
      paragraphs: [
        `Thank you for joining ${o.creator}. You pay ${o.price}${o.date ? `; the next payment is on ${o.date}` : ''}.`,
        'Your member page opens members-only shows and replays, and lets you cancel in one click at any time. You keep access until the end of the month you paid for.',
        'Keep this email: the button is your own link and works without a password.',
      ],
      button: { label: 'Open my member page', href: o.link }, footer,
    });
    case 'renewal': return renderEmail(`Your ${o.creator} membership renews on ${o.date ?? 'soon'}`, {
      preheader: `${o.price} on ${o.date ?? 'the renewal date'}. Cancel in one click if you want to stop.`, heading: 'Your membership renews soon',
      paragraphs: [`Your ${o.tier} membership of ${o.creator} renews on ${o.date ?? 'its renewal date'} for ${o.price}.`, 'Nothing to do if you want to stay. To stop, cancel from your member page before then and you will not be charged again.'],
      button: { label: 'Manage or cancel', href: o.link }, footer,
    });
    case 'cancel_scheduled': return renderEmail(`Your ${o.creator} membership will end on ${o.date ?? 'the end of the period'}`, {
      preheader: 'You will not be charged again.', heading: 'Membership cancelled',
      paragraphs: [`You cancelled your ${o.tier} membership of ${o.creator}. You will not be charged again.`, `Members-only shows and replays stay open until ${o.date ?? 'the end of the month you paid for'}. Changed your mind? Keep it with one click before then.`],
      button: { label: 'Keep my membership', href: o.link }, footer,
    });
    case 'ended': return renderEmail(`Your ${o.creator} membership has ended`, {
      preheader: 'No more charges.', heading: 'Membership ended',
      paragraphs: [`Your ${o.tier} membership of ${o.creator} has ended and nothing more will be charged. Members-only shows and replays are closed to you now.`, 'You can join again at any time from the member page.'],
      button: { label: 'Open my member page', href: o.link }, footer,
    });
    case 'link': return renderEmail(`Your member page for ${o.creator}`, {
      preheader: 'Your own link to members-only shows and your membership.', heading: 'Your member page',
      paragraphs: [`Here is your link to your ${o.tier} membership of ${o.creator}: members-only shows and replays, and cancel in one click.`, 'If you did not ask for this, you can ignore it; nobody else got the link.'],
      button: { label: 'Open my member page', href: o.link }, footer,
    });
  }
}
