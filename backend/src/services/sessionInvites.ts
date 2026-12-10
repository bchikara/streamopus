import { randomBytes } from 'crypto';
import { inviteHintOf } from '../utils/growthRules';
import { growthSecret } from './growth/profile';
import Session, { ISession } from '../models/Session';
import User from '../models/User';
import { senderAddress, sendDeps, sendEmail } from './emailService';
import { unsubscribeUrlOf } from './email/prepare';
import type { UnsubscribeScope } from './email/unsubscribeToken';
import { bookingSlot, cancelEmail, inviteEmail, type InviteRole, type InviteVariant } from './inviteEmail';
import type { EmailKind } from './email/catalog';
import { appUrl } from './email/links';
import { inviteIcs, inviteUid, type IcsMethod } from './inviteIcs';
import { logger } from '../utils/logger';

/**
 * Emailing invites for a session: the invite itself (with a calendar event
 * when the session is booked ahead), the update when its time changes, the
 * reminders 24 hours and 1 hour before, and the cancellation. Links are built
 * here from the session's own tokens; nothing a browser sends ends up in an
 * email except the escaped addresses and the session's own name and note.
 * Calendar events follow services/inviteIcs.ts: one UID per person, SEQUENCE
 * from Session.inviteSequence.
 */

export type InviteKind = InviteVariant;
type Person = { email: string; role: InviteRole };

const unsubscribeUrlFor = (scope: UnsubscribeScope): string => unsubscribeUrlOf(sendDeps(), scope);

async function linkFor(session: ISession, role: InviteRole): Promise<string> {
  if (role === 'producer' && !session.producerToken) {
    session.producerToken = randomBytes(9).toString('base64url');
    await session.save();
  }
  const token = role === 'producer' ? session.producerToken : session.shareToken;
  return appUrl(`/join/${token}`);
}

function whenText(session: ISession, start: number): string {
  const tz = session.timezone || 'UTC';
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: tz, ...o }).format(new Date(start));
  return `${fmt({ weekday: 'long', month: 'long', day: 'numeric' })} at ${fmt({ hour: 'numeric', minute: '2-digit' })} ${fmt({ timeZoneName: 'short' }).split(' ').pop()}`;
}

const MAIL_KIND: Record<InviteKind, EmailKind> = { invite: 'session_invite', update: 'session_update', 'reminder-day': 'session_reminder', 'reminder-hour': 'session_reminder' };
const isReminder = (kind: InviteKind) => kind === 'reminder-day' || kind === 'reminder-hour';

const hostName = async (session: ISession): Promise<string> =>
  (await User.findById(session.userId).select('name').lean<{ name?: string }>())?.name || 'Your host';

/** The booking's time when it is still ahead; past or unbooked sessions get no calendar event. */
function slotAhead(session: ISession): { start: number; end: number } | null {
  const slot = bookingSlot(session.date, session.startTime, session.endTime, session.timezone || 'UTC');
  return slot && slot.end > Date.now() ? slot : null;
}

/** Raises the booking's calendar SEQUENCE atomically and returns the new value (also set on `session`). */
export async function bumpInviteSequence(session: ISession): Promise<number> {
  const r = await Session.findOneAndUpdate({ _id: session._id }, { $inc: { inviteSequence: 1 } }, { new: true, projection: { inviteSequence: 1 } }).lean<{ inviteSequence?: number }>();
  session.inviteSequence = r?.inviteSequence ?? (session.inviteSequence ?? 0) + 1;
  return session.inviteSequence;
}

function calendarFile(session: ISession, p: Person, o: { method: IcsMethod; host: string; slot: { start: number; end: number }; link: string }) {
  const content = inviteIcs({
    method: o.method, uid: inviteUid(String(session._id), p.email), sequence: session.inviteSequence ?? 0,
    title: session.name, start: o.slot.start, end: o.slot.end, link: o.link, note: session.description || undefined,
    organizer: { name: o.host, email: senderAddress() }, attendee: { email: p.email, role: p.role },
  });
  return { filename: o.method === 'CANCEL' ? 'cancel.ics' : 'invite.ics', method: o.method, content };
}

/** Reminders carry no calendar file: the event is already in the calendar from the invite. */
const withCalendar = (kind: InviteKind) => kind === 'invite' || kind === 'update';

function recordInvited(session: ISession, people: Person[], sent: string[], kind: InviteKind): void {
  const now = new Date();
  for (const p of people) {
    const existing = session.invitees.find((i) => i.email.toLowerCase() === p.email.toLowerCase());
    if (existing) { existing.role = p.role; if (sent.includes(p.email) && kind === 'invite') existing.invitedAt = now; }
    else session.invitees.push({ email: p.email, role: p.role, ...(sent.includes(p.email) ? { invitedAt: now } : {}) });
  }
}

/** Emails each address and records it on the session's invite list. Returns who got it and who did not. */
export async function sendSessionInvites(session: ISession, people: Person[], kind: InviteKind = 'invite') {
  const host = await hostName(session);
  const ahead = slotAhead(session);
  // Someone new after a removal would otherwise get a REQUEST no newer than the CANCEL their calendar holds.
  const newcomer = people.some((p) => !session.invitees.some((i) => i.email.toLowerCase() === p.email.toLowerCase()));
  if (ahead && kind === 'invite' && newcomer && (session.inviteSequence ?? 0) > 0) await bumpInviteSequence(session);
  const sent: string[] = []; const failed: string[] = [];
  for (const p of people) {
    const base = await linkFor(session, p.role);
    // A guest's own copy carries an opaque key for their address (never the address), so the end screen can pre-fill their sign-up (services/growth/guestContact.ts).
    const link = p.role === 'guest' ? `${base}?i=${inviteHintOf(growthSecret(), String(session._id), p.email)}` : base;
    const unsubscribe = { t: 'invitee' as const, sessionId: String(session._id), email: p.email };
    const mail = inviteEmail({
      host, title: session.name, role: p.role, link, when: ahead ? whenText(session, ahead.start) : undefined, note: session.description || undefined,
      variant: kind, ...(isReminder(kind) ? { stopRemindersLink: unsubscribeUrlFor(unsubscribe) } : {}),
    });
    try {
      await sendEmail({
        kind: MAIL_KIND[kind], to: p.email, ...mail, ...(isReminder(kind) ? { unsubscribe } : {}),
        ...(ahead && withCalendar(kind) ? { icalEvent: calendarFile(session, p, { method: 'REQUEST', host, slot: ahead, link }) } : {}),
      });
      sent.push(p.email);
    } catch (e) {
      failed.push(p.email);
      logger.warn('Invite email failed', { sessionId: String(session._id), error: e instanceof Error ? e.message : String(e) });
    }
  }
  recordInvited(session, people, sent, kind);
  await Session.updateOne({ _id: session._id }, { $set: { invitees: session.invitees } });
  return { sent, failed };
}

/**
 * Tells each person the session is off (`removed`: only they were taken off
 * the list) with a METHOD:CANCEL for the same UID at the current SEQUENCE;
 * callers raise the SEQUENCE first. Does not touch the invite list.
 */
export async function sendSessionCancellations(session: ISession, people: Person[], removed: boolean) {
  const ahead = slotAhead(session);
  // Nothing to call off once the booking's time has passed.
  if (!people.length || !ahead) return { sent: [] as string[], failed: [] as string[] };
  const host = await hostName(session);
  const sent: string[] = []; const failed: string[] = [];
  for (const p of people) {
    const link = appUrl('/join');
    const mail = cancelEmail({ host, title: session.name, when: whenText(session, ahead.start), removed });
    try {
      await sendEmail({ kind: 'session_cancelled', to: p.email, ...mail, icalEvent: calendarFile(session, p, { method: 'CANCEL', host, slot: ahead, link }) });
      sent.push(p.email);
    } catch (e) {
      failed.push(p.email);
      logger.warn('Cancellation email failed', { sessionId: String(session._id), error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { sent, failed };
}

/** Invitees who were emailed an invite: the people whose calendars hold this booking. */
export const emailedInvitees = (list: ISession['invitees']): Person[] =>
  list.filter((i) => i.invitedAt && (i.role === 'guest' || i.role === 'producer')).map((i) => ({ email: i.email, role: i.role as InviteRole }));
