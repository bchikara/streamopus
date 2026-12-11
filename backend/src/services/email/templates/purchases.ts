import { renderEmail, type RenderedEmail } from '../layout';

/**
 * Emails to people who bought a creator's product or pay-per-view (no Cue
 * account needed), Gumroad's receipt pattern: what they bought, the price,
 * and their own link, which works without a password. The refund email says
 * access has ended. Pure.
 */

export type PurchaseMailKind = 'access' | 'refunded';

export interface PurchaseMailInput {
  kind: PurchaseMailKind;
  creator: string;
  title: string;
  /** "$12.00" style text. */
  price: string;
  /** 'file' downloads, 'video' watches. */
  what: 'file' | 'video';
  link: string;
}

const WHY = (creator: string) => `You got this because you bought from ${creator} on Cue. Emails about a purchase cannot be turned off.`;

export function purchaseMail(o: PurchaseMailInput): RenderedEmail {
  const footer = { why: WHY(o.creator) };
  if (o.kind === 'refunded') {
    return renderEmail(`Refunded: ${o.title}`, {
      preheader: `${o.price} is on its way back to you.`, heading: 'Your purchase was refunded',
      paragraphs: [`${o.creator} refunded ${o.title} (${o.price}). The money goes back to the card you paid with; banks usually take 5 to 10 days.`, `Your link no longer ${o.what === 'video' ? 'plays the video' : 'downloads the file'}.`],
      footer,
    });
  }
  return renderEmail(`Your purchase: ${o.title}`, {
    preheader: `${o.price} from ${o.creator}. Your link is inside.`, heading: o.what === 'video' ? 'Ready to watch' : 'Ready to download',
    paragraphs: [
      `Thank you for buying ${o.title} from ${o.creator} for ${o.price}.`,
      o.what === 'video' ? 'Watch it any time from your link.' : 'Download it from your link. Each download link works for a few minutes, and the page shows how many downloads you have left.',
      'Keep this email: the button is your own link and works without a password. Lost it? Ask for it again on the product page.',
    ],
    button: { label: o.what === 'video' ? 'Watch now' : 'Download', href: o.link }, footer,
  });
}

export interface PurchaseListInput { creator: string; items: Array<{ title: string; link: string }> }

/** "Email me my links": every purchase of that address from that creator, one link each. */
export function purchaseLinksMail(o: PurchaseListInput): RenderedEmail {
  const first = o.items[0];
  return renderEmail(`Your purchases from ${o.creator}`, {
    preheader: 'Your own links to what you bought.', heading: 'Your purchases',
    paragraphs: [
      `Here ${o.items.length === 1 ? 'is your link' : 'are your links'} to what you bought from ${o.creator}:`,
      ...o.items.map((i) => `${i.title}: ${i.link}`),
      'If you did not ask for this, you can ignore it; nobody else got these links.',
    ],
    ...(first ? { button: { label: o.items.length === 1 ? 'Open my purchase' : `Open ${first.title}`, href: first.link } } : {}),
    footer: { why: WHY(o.creator) },
  });
}
