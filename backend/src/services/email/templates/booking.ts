import { renderEmail, type RenderedEmail } from '../layout';

/**
 * Guest booking emails (services/guestBooking/emails.ts): Calendly's set, to
 * both sides, each with the time in the reader's own zone. The guest's copy
 * always carries the studio link and their own reschedule/cancel link; the
 * host's copy points at the guest list. Every value from people is escaped by
 * the layout; links are built by the server. Pure.
 */

export type BookingMailKind = 'confirmed' | 'moved' | 'cancelled' | 'reminder-day' | 'reminder-hour';

export interface BookingMailInput {
  kind: BookingMailKind;
  to: 'guest' | 'host';
  show: string;
  host: string;
  guest: string;
  /** "Tuesday, December 2 at 3:00 PM EST" in the reader's zone. */
  when: string;
  /** The earlier time, for a move. */
  was?: string;
  /** Guest: the studio join link. Host: the session in the studio. */
  link: string;
  /** Guest only: reschedule or cancel. */
  manageLink?: string;
  /** Guest only: the release still needs signing. */
  releaseDue?: boolean;
  /** Host only: the guest list. */
  guestsLink?: string;
  topics?: string;
  /** Who cancelled, for the other side. */
  cancelledBy?: 'guest' | 'host';
}

const WHY_GUEST = (show: string) => `You got this because you booked a time to be a guest on ${show}. Emails about a booking you made cannot be turned off; cancel the booking to stop them.`;
const WHY_HOST = 'You got this because a guest used your booking page on Cue. Turn the page off in Settings > Guest booking to stop new bookings.';

function guestMail(o: BookingMailInput): RenderedEmail {
  const footer = { why: WHY_GUEST(o.show) };
  const links = [
    ...(o.manageLink ? [{ label: 'Reschedule or cancel', href: o.manageLink }] : []),
    ...(o.releaseDue && o.manageLink ? [{ label: 'Sign the guest release', href: o.manageLink }] : []),
  ];
  const release = o.releaseDue ? ['Before the show, please sign the guest release from your booking page (or in the green room on the day).'] : [];
  switch (o.kind) {
    case 'confirmed': return renderEmail(`You're booked on ${o.show}`, {
      preheader: `${o.when} with ${o.host}. The calendar invite is attached.`, eyebrow: o.host, heading: `You're booked on ${o.show}`, emphasis: o.when,
      paragraphs: ['The calendar invite is attached. On the day, open the link below a few minutes early: it starts with a camera and mic check, no install.', ...release],
      button: { label: 'Open the studio link', href: o.link }, links, footer,
    });
    case 'moved': return renderEmail(`New time: ${o.show}`, {
      preheader: `Now ${o.when}.`, eyebrow: o.host, heading: 'Your booking moved', struck: o.was, emphasis: o.when,
      paragraphs: ['Your calendar event is updated by the attached invite. The studio link stays the same.', ...release],
      button: { label: 'Open the studio link', href: o.link }, links, footer,
    });
    case 'cancelled': return renderEmail(`Cancelled: ${o.show}`, {
      preheader: 'This booking is off.', eyebrow: o.host, heading: 'Booking cancelled', struck: o.when,
      paragraphs: [o.cancelledBy === 'host' ? `${o.host} cancelled this booking.` : 'You cancelled this booking. The attached update removes it from your calendar.', 'Nothing else to do.'],
      footer,
    });
    case 'reminder-day':
    case 'reminder-hour': return renderEmail(`${o.kind === 'reminder-day' ? 'Tomorrow' : 'In an hour'}: ${o.show}`, {
      preheader: `${o.when} with ${o.host}.`, eyebrow: o.host, heading: o.kind === 'reminder-day' ? 'You are on the show tomorrow' : 'You are on the show in an hour', emphasis: o.when,
      paragraphs: ['Use headphones if you can, and open the link a few minutes early for the camera and mic check.', ...release],
      button: { label: 'Open the studio link', href: o.link }, links, footer,
    });
  }
}

function hostMail(o: BookingMailInput): RenderedEmail {
  const footer = { why: WHY_HOST, ...(o.guestsLink ? { manage: { label: 'Your guests', href: o.guestsLink } } : {}) };
  const links = o.guestsLink ? [{ label: 'See your guests', href: o.guestsLink }] : [];
  switch (o.kind) {
    case 'confirmed': return renderEmail(`${o.guest} booked ${o.show}`, {
      preheader: `${o.when}. The calendar invite is attached.`, eyebrow: o.show, heading: `${o.guest} booked a time`, emphasis: o.when,
      paragraphs: ['The session is on your schedule and the calendar invite is attached.'], ...(o.topics ? { quote: o.topics } : {}),
      button: { label: 'Open the session', href: o.link }, links, footer,
    });
    case 'moved': return renderEmail(`${o.guest} moved their booking: ${o.show}`, {
      preheader: `Now ${o.when}.`, eyebrow: o.show, heading: `${o.guest} picked a new time`, struck: o.was, emphasis: o.when,
      paragraphs: ['The session and your calendar event are updated.'], button: { label: 'Open the session', href: o.link }, links, footer,
    });
    case 'cancelled': return renderEmail(`${o.guest} cancelled: ${o.show}`, {
      preheader: 'The session is off your schedule.', eyebrow: o.show, heading: `${o.guest} cancelled`, struck: o.when,
      paragraphs: ['The session is cancelled and the time is open on your booking page again.'], links, footer,
    });
    case 'reminder-day':
    case 'reminder-hour': return renderEmail(`${o.kind === 'reminder-day' ? 'Tomorrow' : 'In an hour'}: ${o.guest} on ${o.show}`, {
      preheader: o.when, eyebrow: o.show, heading: `${o.guest} is on ${o.kind === 'reminder-day' ? 'tomorrow' : 'in an hour'}`, emphasis: o.when,
      paragraphs: o.releaseDue ? [`${o.guest} has not signed your guest release yet. They can sign it in the green room.`] : [], button: { label: 'Open the session', href: o.link }, links, footer,
    });
  }
}

export const bookingMail = (o: BookingMailInput): RenderedEmail => (o.to === 'guest' ? guestMail(o) : hostMail(o));
