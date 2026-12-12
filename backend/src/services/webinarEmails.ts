import { fillColour, inkOn, renderEmail, type RenderedEmail } from './email/layout';

/**
 * The emails a registrant receives, in the light tape look with the host's
 * brand accent on the one button: confirmation (with the personal watch link
 * and a calendar file), reminders, "We're live", and "Replay is ready". Each
 * carries an unsubscribe link (that registrant only). Pure: links and text in.
 */

/** 'resume': a paid registration still being paid; the button is the open Stripe checkout, not a watch link. */
export type WebinarMailKind = 'confirm' | 'reminder' | 'live' | 'replay' | 'resume';

export interface WebinarMailInput {
  kind: WebinarMailKind;
  host: string;
  title: string;
  name: string;
  when: string;
  watchLink: string;
  unsubscribeLink: string;
  accent?: string;
  /** For reminders: "tomorrow", "in one hour". */
  lead?: string;
  /** White label: the workspace's name in place of Cue (wordmark and footer). */
  brandName?: string;
  /** For the replay: when access ends, as text. */
  expires?: string;
}

export { inkOn };

function copy(o: WebinarMailInput): { subject: string; lead: string; button: string; body: string } {
  switch (o.kind) {
    case 'confirm': return { subject: `You're registered: ${o.title}`, lead: `You're registered, ${o.name}.`, button: 'Your watch page', body: `${o.when}. Use the button below to watch; it is your own link, so keep it to yourself.` };
    case 'reminder': return { subject: `${o.lead ? o.lead[0].toUpperCase() + o.lead.slice(1) : 'Soon'}: ${o.title}`, lead: `${o.title} starts ${o.lead ?? 'soon'}.`, button: 'Your watch page', body: `${o.when}.` };
    case 'live': return { subject: `We're live: ${o.title}`, lead: `${o.title} is live now.`, button: 'Watch now', body: 'Join from your browser, no download needed.' };
    case 'resume': return { subject: `Finish your ticket: ${o.title}`, lead: `Finish paying for ${o.title}.`, button: 'Finish paying', body: `Someone, probably you, tried to register this address again while its payment is still open${o.expires ? ` (until ${o.expires})` : ''}. Use the button to finish on Stripe. If it was not you, ignore this email; nothing is charged unless you pay.` };
    case 'replay': return { subject: `Replay is ready: ${o.title}`, lead: `The replay of ${o.title} is ready.`, button: 'Watch the replay', body: o.expires ? `You can watch it until ${o.expires}.` : 'Watch it whenever suits you.' };
  }
}

/** The footer every registrant email shares: who it is for and the link that stops them. */
export const registrantFooter = (host: string, unsubscribeLink: string, brandName?: string) => ({
  why: brandName ? `Sent for ${host} because you registered for this event.` : `Sent by Cue for ${host} because you registered for this event.`,
  manage: { label: 'Stop emails about this event', href: unsubscribeLink },
});

export function webinarMail(o: WebinarMailInput): RenderedEmail {
  const c = copy(o);
  return renderEmail(c.subject, {
    preheader: c.body,
    eyebrow: o.host,
    heading: c.lead,
    paragraphs: [c.body],
    button: { label: c.button, href: o.watchLink, fill: fillColour(o.accent) },
    footer: registrantFooter(o.host, o.unsubscribeLink, o.brandName),
    ...(o.brandName ? { brand: o.brandName } : {}),
  });
}
