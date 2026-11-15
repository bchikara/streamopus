import { randomBytes } from 'crypto';
import Session, { ISession } from '../models/Session';
import User from '../models/User';
import { env } from '../config/env';
import { sendEmail } from './emailService';
import { bookingSlot, inviteEmail, inviteIcs, type InviteRole } from './inviteEmail';
import { logger } from '../utils/logger';

/**
 * Emailing invites for a session: the invite itself (with a calendar event
 * when the session is booked ahead), the update when its time changes, and
 * the reminders 24 hours and 1 hour before. Links are built here from the
 * session's own tokens; nothing a browser sends ends up in an email except
 * the escaped addresses and the session's own name and note.
 */

export type InviteKind = 'invite' | 'update' | 'reminder-day' | 'reminder-hour';

async function linkFor(session: ISession, role: InviteRole): Promise<string> {
  if (role === 'producer' && !session.producerToken) {
    session.producerToken = randomBytes(9).toString('base64url');
    await session.save();
  }
  const token = role === 'producer' ? session.producerToken : session.shareToken;
  return `${env.FRONTEND_URL.replace(/\/$/, '')}/join/${token}`;
}

function whenText(session: ISession, start: number): string {
  const tz = session.timezone || 'UTC';
  const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-US', { timeZone: tz, ...o }).format(new Date(start));
  return `${fmt({ weekday: 'long', month: 'long', day: 'numeric' })} at ${fmt({ hour: 'numeric', minute: '2-digit' })} ${fmt({ timeZoneName: 'short' }).split(' ').pop()}`;
}

const SUBJECT_PREFIX: Record<InviteKind, string> = { invite: '', update: 'New time: ', 'reminder-day': 'Tomorrow: ', 'reminder-hour': 'In an hour: ' };

/** Emails each address and records it on the session's invite list. Returns who got it and who did not. */
export async function sendSessionInvites(session: ISession, people: Array<{ email: string; role: InviteRole }>, kind: InviteKind = 'invite') {
  const host = (await User.findById(session.userId).select('name').lean<{ name?: string }>())?.name || 'Your host';
  const slot = bookingSlot(session.date, session.startTime, session.endTime, session.timezone || 'UTC');
  const ahead = slot && slot.end > Date.now() ? slot : null;
  const sent: string[] = []; const failed: string[] = [];
  for (const p of people) {
    const link = await linkFor(session, p.role);
    const mail = inviteEmail({ host, title: session.name, role: p.role, link, when: ahead ? whenText(session, ahead.start) : undefined, note: session.description || undefined });
    try {
      await sendEmail({
        to: p.email, subject: SUBJECT_PREFIX[kind] + mail.subject, html: mail.html, text: mail.text,
        ...(ahead ? { icalEvent: { filename: 'invite.ics', method: 'PUBLISH' as const, content: inviteIcs({ uid: `${session._id}-${p.email}`, title: session.name, start: ahead.start, end: ahead.end, link, note: session.description }) } } : {}),
      });
      sent.push(p.email);
    } catch (e) {
      failed.push(p.email);
      logger.warn('Invite email failed', { sessionId: String(session._id), error: e instanceof Error ? e.message : String(e) });
    }
  }
  // Keep the invite list in step: add new people, stamp who was emailed.
  const now = new Date();
  for (const p of people) {
    const existing = session.invitees.find((i) => i.email.toLowerCase() === p.email.toLowerCase());
    if (existing) { existing.role = p.role; if (sent.includes(p.email) && kind === 'invite') existing.invitedAt = now; }
    else session.invitees.push({ email: p.email, role: p.role, ...(sent.includes(p.email) ? { invitedAt: now } : {}) });
  }
  await Session.updateOne({ _id: session._id }, { $set: { invitees: session.invitees } });
  return { sent, failed };
}
