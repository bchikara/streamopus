import User from '../../models/User';
import type { ISession } from '../../models/Session';
import type { IGuestBooking } from '../../models/GuestBooking';
import { ReleaseSignature } from '../../models/ReleaseSignature';
import { senderAddress, sendEmail } from '../emailService';
import { appUrl } from '../email/links';
import type { EmailKind } from '../email/catalog';
import { inviteIcs, inviteUid, type IcsMethod } from '../inviteIcs';
import { bookingMail, type BookingMailKind } from '../email/templates/booking';
import { manageToken } from './tokens';
import { logger } from '../../utils/logger';

/**
 * Sends a booking's emails to both sides with the calendar file: the guest's
 * event uses the session's own invite UID (services/inviteIcs.ts), so a later
 * change the host makes through the ordinary booking path updates the same
 * calendar entry; the host's has its own UID per booking. SEQUENCE is the
 * session's inviteSequence, raised by the caller before a move or cancel.
 */

export interface MailParts {
  booking: Pick<IGuestBooking, '_id' | 'nonce' | 'guest' | 'releaseFormId'>;
  session: Pick<ISession, '_id' | 'name' | 'shareToken' | 'slug' | 'inviteSequence' | 'userId' | 'timezone'>;
  show: string;
  slot: { start: number; end: number };
}

export function whenText(ms: number, tz: string): string {
  const zone = tz || 'UTC';
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: zone, ...o }).format(new Date(ms));
  return `${f({ weekday: 'long', month: 'long', day: 'numeric' })} at ${f({ hour: 'numeric', minute: '2-digit' })} ${f({ timeZoneName: 'short' }).split(' ').pop()}`;
}

export const manageLinkOf = (b: { _id: unknown; nonce: string }): string => appUrl(`/booking/${manageToken(b)}`);
export const joinLinkOf = (session: Pick<ISession, 'shareToken'>, b: { _id: unknown; nonce: string }): string =>
  appUrl(`/join/${session.shareToken}?b=${encodeURIComponent(manageToken(b))}`);
const studioLinkOf = (session: Pick<ISession, '_id' | 'slug'>): string => appUrl(`/studio/${session.slug || String(session._id)}`);
const GUESTS_LINK = () => appUrl('/dashboard/settings?s=guests');

async function releaseDue(b: MailParts['booking']): Promise<boolean> {
  if (!b.releaseFormId) return false;
  return !(await ReleaseSignature.exists({ bookingId: b._id }));
}

function ics(p: MailParts, who: 'guest' | 'host', method: IcsMethod, host: { name: string; email: string }, link: string) {
  const guestSide = who === 'guest';
  const content = inviteIcs({
    method, uid: guestSide ? inviteUid(String(p.session._id), p.booking.guest.email) : `booking-${String(p.booking._id)}-host`,
    sequence: p.session.inviteSequence ?? 0, title: guestSide ? p.session.name : `${p.booking.guest.name} on ${p.show}`,
    start: p.slot.start, end: p.slot.end, link, note: guestSide ? `With ${host.name}` : undefined,
    organizer: { name: host.name, email: senderAddress() }, attendee: { email: guestSide ? p.booking.guest.email : host.email, role: guestSide ? 'guest' : 'producer' },
  });
  return { filename: method === 'CANCEL' ? 'cancel.ics' : 'invite.ics', method, content };
}

const KIND: Record<BookingMailKind, { guest: EmailKind; host: EmailKind }> = {
  confirmed: { guest: 'booking_confirmed', host: 'booking_host_new' },
  moved: { guest: 'booking_moved', host: 'booking_moved' },
  cancelled: { guest: 'booking_cancelled', host: 'booking_cancelled' },
  'reminder-day': { guest: 'booking_reminder', host: 'booking_reminder' },
  'reminder-hour': { guest: 'booking_reminder', host: 'booking_reminder' },
};

const withCalendar = (k: BookingMailKind) => k === 'confirmed' || k === 'moved' || k === 'cancelled';

async function send(kind: EmailKind, to: string, mail: ReturnType<typeof bookingMail>, icalEvent?: ReturnType<typeof ics>): Promise<boolean> {
  try {
    await sendEmail({ kind, to, ...mail, ...(icalEvent ? { icalEvent } : {}) });
    return true;
  } catch (e) {
    logger.warn('Booking email failed', { kind, error: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

/** Both sides' email for one change. `only` limits it to one side (reminders the host turned off, say). */
export async function sendBookingMails(kind: BookingMailKind, p: MailParts, o: { wasStart?: number; cancelledBy?: 'guest' | 'host'; only?: 'guest' | 'host' } = {}): Promise<void> {
  const host = await User.findById(p.session.userId).select('name email').lean<{ name?: string; email?: string }>();
  const hostInfo = { name: host?.name || 'Your host', email: host?.email || '' };
  const due = await releaseDue(p.booking);
  const method: IcsMethod = kind === 'cancelled' ? 'CANCEL' : 'REQUEST';
  const guestTz = p.booking.guest.timezone || p.session.timezone || 'UTC';
  const hostTz = p.session.timezone || 'UTC';
  const base = { kind, show: p.show, host: hostInfo.name, guest: p.booking.guest.name, cancelledBy: o.cancelledBy, releaseDue: due };
  if (o.only !== 'host') {
    const link = joinLinkOf(p.session, p.booking);
    const mail = bookingMail({ ...base, to: 'guest', when: whenText(p.slot.start, guestTz), was: o.wasStart ? whenText(o.wasStart, guestTz) : undefined, link, manageLink: manageLinkOf(p.booking) });
    await send(KIND[kind].guest, p.booking.guest.email, mail, withCalendar(kind) ? ics(p, 'guest', method, hostInfo, link) : undefined);
  }
  if (o.only !== 'guest' && hostInfo.email) {
    const link = studioLinkOf(p.session);
    const mail = bookingMail({ ...base, to: 'host', when: whenText(p.slot.start, hostTz), was: o.wasStart ? whenText(o.wasStart, hostTz) : undefined, link, guestsLink: GUESTS_LINK(), topics: kind === 'confirmed' ? p.booking.guest.topics || undefined : undefined });
    await send(KIND[kind].host, hostInfo.email, mail, withCalendar(kind) ? ics(p, 'host', method, hostInfo, link) : undefined);
  }
}
