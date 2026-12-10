import { renderEmail, type RenderedEmail } from '../layout';

/**
 * Trust and safety emails (services/trust/notify.ts). Calm and plain, the way
 * YouTube's and Vimeo's notices read at their best: what happened, which item,
 * what it means for the account, and how to ask for another look. No threats,
 * no capitals, no red. Required (account matters), so no unsubscribe; replies
 * reach support (services/email/catalog.ts replyTo). Pure.
 */

const WHY = 'You got this because it is about your Cue account. Emails about your account cannot be turned off.';

export interface TakenDownInput { name: string; title: string; reason: string; dmca: boolean; appealLink: string }

export function contentTakenDownMail(o: TakenDownInput): RenderedEmail {
  const how = o.dmca
    ? 'If you believe it was removed by mistake, or you have the rights to use it, you can send a counter-notice. We pass it to the person who complained and, unless they tell us they have gone to court, put the item back after about two weeks.'
    : 'If you think we got this wrong, reply to this email or use the button below and tell us why. A person on the team reads every appeal.';
  return renderEmail(`We took down "${o.title}"`, {
    preheader: `It is no longer visible to anyone else. ${o.dmca ? 'You can send a counter-notice.' : 'You can ask us to look again.'}`,
    heading: 'We took down one of your items',
    paragraphs: [
      `Hi ${o.name}, after ${o.dmca ? 'a copyright notice' : 'a report'} we reviewed "${o.title}" and took it down. ${o.reason}`,
      'It is still in your Library, but its public pages, review links, replay and feed no longer show it. Nothing else in your account changed.',
      how,
    ],
    button: { label: o.dmca ? 'Send a counter-notice' : 'Ask us to look again', href: o.appealLink },
    footer: { why: WHY },
  });
}

export function contentRestoredMail(o: { name: string; title: string; link: string }): RenderedEmail {
  return renderEmail(`Your item "${o.title}" is back`, {
    preheader: 'Its public pages and links work again.',
    heading: 'Your item is back',
    paragraphs: [`Hi ${o.name}, we put "${o.title}" back. Its public pages, review links and feed work again as before.`],
    button: { label: 'Open Cue', href: o.link },
    footer: { why: WHY },
  });
}

export function accountWarningMail(o: { name: string; title: string; note: string; link: string }): RenderedEmail {
  return renderEmail('A note about your Cue account', {
    preheader: 'Nothing was removed. Please read this note from our team.',
    heading: 'A note from the Cue team',
    paragraphs: [
      `Hi ${o.name}, we received a report about "${o.title}". We looked at it and did not remove anything, but we want to let you know what was raised.`,
      'If this happens again we may take content down or pause the account. If you have questions, reply to this email.',
    ],
    quote: o.note,
    button: { label: 'Read the rules', href: o.link },
    footer: { why: WHY },
  });
}

export function accountSuspendedMail(o: { name: string; reason: string; link: string }): RenderedEmail {
  return renderEmail('Your Cue account is paused', {
    preheader: 'Sign-in, public pages and scheduled posts are paused. You can appeal.',
    heading: 'Your account is paused',
    paragraphs: [
      `Hi ${o.name}, we paused your Cue account. ${o.reason}`,
      'While it is paused you cannot sign in, your public pages and feeds are not shown, your API keys do not work, and scheduled posts and streams wait. Nothing has been deleted.',
      'If you think this is a mistake, reply to this email or use the button below. A person on the team reads every appeal.',
    ],
    button: { label: 'Appeal', href: o.link },
    footer: { why: WHY },
  });
}

export function accountRestoredMail(o: { name: string; link: string }): RenderedEmail {
  return renderEmail('Your Cue account is active again', {
    preheader: 'You can sign in, and your pages and scheduled posts are back.',
    heading: 'Your account is active again',
    paragraphs: [`Hi ${o.name}, your account is active again. You can sign in, your public pages and feeds are back, and scheduled posts carry on (any whose time passed go out now).`],
    button: { label: 'Sign in', href: o.link },
    footer: { why: WHY },
  });
}

export function dmcaCounterMail(o: { name: string; work: string; restoreAfter: string; counter: string }): RenderedEmail {
  return renderEmail('A counter-notice to your copyright notice', {
    preheader: `The material may be restored after ${o.restoreAfter} unless you file a court action.`,
    heading: 'We received a counter-notice',
    paragraphs: [
      `Hi ${o.name}, the person whose material was removed after your notice about "${o.work}" sent a counter-notice. A copy is below.`,
      `Under 17 USC 512(g) we may restore the material after ${o.restoreAfter} unless you tell us before then that you have filed a court action to stop it. Reply to this email to tell us.`,
    ],
    quote: o.counter,
    footer: { why: 'You got this because you sent Cue a copyright notice.' },
  });
}
