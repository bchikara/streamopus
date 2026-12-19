import mongoose from 'mongoose';
import Meeting, { type IMeeting, type IMeetingFollowUp } from '../models/Meeting';
import Session from '../models/Session';
import User from '../models/User';
import { EmailSuppressedError, sendDeps, sendEmail } from './emailService';
import { unsubscribeUrlOf } from './email/prepare';
import { meetingFollowUpMail } from './email/templates/meeting';
import { everyoneNotes } from './meetingNotesStore';
import type { DraftInput, FollowUpBody } from '../utils/meetingDrafts';
import { logger } from '../utils/logger';

/**
 * The host's follow-up email (controllers/meetingFollowUpController.ts). The
 * draft is written from the notes (utils/meetingDrafts.ts, or AI), kept on the
 * meeting while the host edits it, and sent only when the host presses Send,
 * one email per ticked person, Reply-To the host, each with a stop link.
 * Recipients are the people in the meeting other than the host; a guest who
 * joined by link has no mailbox and cannot be ticked.
 */

export type MeetingDoc = Pick<IMeeting, '_id' | 'userId' | 'sessionId' | 'name' | 'startedAt' | 'people' | 'optedOut' | 'lines' | 'notes' | 'followUp'>;

export interface Recipient { userId: string; name: string; canEmail: boolean; why?: string }
interface RecipientRow extends Recipient { email?: string }

/** The session's time zone (the meeting's), UTC when unknown. */
export async function meetingZone(sessionId: unknown): Promise<string> {
  const s = await Session.findById(sessionId).select('timezone').lean<{ timezone?: string }>();
  return s?.timezone || 'UTC';
}

/** "Wednesday, November 25" in the zone; an unknown zone reads as UTC. */
export function dayLabelIn(at: Date, timeZone: string): string {
  const o: Intl.DateTimeFormatOptions = { weekday: 'long', month: 'long', day: 'numeric' };
  try { return at.toLocaleDateString('en-US', { ...o, timeZone }); } catch { return at.toLocaleDateString('en-US', { ...o, timeZone: 'UTC' }); }
}

/** "Fri, Dec 4" for a yyyy-mm-dd day. */
export function dueDayLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return day;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

export async function hostOf(m: { userId: unknown }): Promise<{ name: string; email?: string }> {
  const u = await User.findById(m.userId).select('name email').lean<{ name?: string; email?: string }>();
  return { name: u?.name || 'The host', ...(u?.email ? { email: u.email } : {}) };
}

export async function draftInputOf(m: MeetingDoc): Promise<DraftInput> {
  const [zone, host] = await Promise.all([meetingZone(m.sessionId), hostOf(m)]);
  // The email goes to everyone in the meeting: only what everyone may read (services/meetingNotesStore.ts everyoneNotes).
  const notes = everyoneNotes(m);
  return {
    meetingName: m.name, dayLabel: dayLabelIn(new Date(m.startedAt), zone), host: host.name,
    summary: notes.summary, decisions: notes.decisions, actions: notes.actions, dueLabel: dueDayLabel,
  };
}

async function recipientRows(m: MeetingDoc): Promise<RecipientRow[]> {
  const host = String(m.userId);
  const ids = [...new Set([...m.people.map((p) => String(p.userId)), ...(m.optedOut ?? [])])]
    .filter((id) => id !== host && mongoose.Types.ObjectId.isValid(id));
  if (!ids.length) return [];
  const users = await User.find({ _id: { $in: ids } }).select('name email provider').lean<Array<{ _id: unknown; name?: string; email?: string; provider?: string }>>();
  return ids.map((id) => {
    const u = users.find((x) => String(x._id) === id);
    const spoke = m.people.find((p) => String(p.userId) === id)?.name;
    const name = spoke || u?.name || 'Someone';
    if (!u) return { userId: id, name, canEmail: false, why: 'No longer has an account' };
    if (u.provider === 'guest' || !u.email) return { userId: id, name, canEmail: false, why: 'Joined as a guest, no email' };
    return { userId: id, name, canEmail: true, email: u.email };
  });
}

/** The people the host can tick, without their addresses. */
export async function recipientsOf(m: MeetingDoc): Promise<Recipient[]> {
  return (await recipientRows(m)).map(({ email: _email, ...r }) => r);
}

/** The addresses of the people the host could email (calendar invitees for the next meeting); never shown to the browser. */
export async function emailsOf(m: MeetingDoc): Promise<string[]> {
  return (await recipientRows(m)).filter((r) => r.canEmail && r.email).map((r) => r.email as string);
}

/** A list of ids is only allowed when each is a person the host can email. */
export function unknownRecipient(to: ReadonlyArray<string>, recipients: ReadonlyArray<Recipient>): string | null {
  const bad = to.find((id) => !recipients.some((r) => r.userId === id && r.canEmail));
  return bad ?? null;
}

export async function saveFollowUp(m: MeetingDoc, body: FollowUpBody, source: IMeetingFollowUp['source']): Promise<IMeetingFollowUp> {
  const followUp: IMeetingFollowUp = {
    subject: body.subject, body: body.body, to: body.to, source, savedAt: new Date(),
    ...(m.followUp?.sentAt ? { sentAt: m.followUp.sentAt, sentTo: m.followUp.sentTo ?? [] } : {}),
  };
  await Meeting.updateOne({ _id: m._id }, { $set: { followUp } });
  return followUp;
}

export type SendStatus = 'sent' | 'stopped' | 'failed';
export interface SendResult { userId: string; name: string; status: SendStatus }

/** Sends the host's email to each ticked person (sequentially, so a slow provider is not flooded). */
export async function sendFollowUp(m: MeetingDoc, body: FollowUpBody): Promise<{ results: SendResult[]; followUp: IMeetingFollowUp }> {
  const [rows, host, zone] = await Promise.all([recipientRows(m), hostOf(m), meetingZone(m.sessionId)]);
  const day = dayLabelIn(new Date(m.startedAt), zone);
  const results: SendResult[] = [];
  for (const id of body.to) {
    const r = rows.find((x) => x.userId === id);
    if (!r?.email) { results.push({ userId: id, name: r?.name ?? 'Someone', status: 'failed' }); continue; }
    const unsubscribe = { t: 'meeting' as const, email: r.email };
    const mail = meetingFollowUpMail({ host: host.name, meeting: m.name, day, subject: body.subject, body: body.body, stopLink: unsubscribeUrlOf(sendDeps(), unsubscribe) });
    try {
      await sendEmail({ kind: 'meeting_followup', to: r.email, ...mail, unsubscribe, ...(host.email ? { replyTo: host.email } : {}) });
      results.push({ userId: id, name: r.name, status: 'sent' });
    } catch (error) {
      const stopped = error instanceof EmailSuppressedError;
      if (!stopped) logger.warn('Meeting follow-up not sent', { meetingId: String(m._id), error: (error as Error).message });
      results.push({ userId: id, name: r.name, status: stopped ? 'stopped' : 'failed' });
    }
  }
  const sentTo = results.filter((x) => x.status === 'sent').map((x) => x.userId);
  const followUp: IMeetingFollowUp = { subject: body.subject, body: body.body, to: body.to, source: m.followUp?.source ?? 'edited', savedAt: new Date(), ...(sentTo.length ? { sentAt: new Date(), sentTo } : m.followUp?.sentAt ? { sentAt: m.followUp.sentAt, sentTo: m.followUp.sentTo ?? [] } : {}) };
  await Meeting.updateOne({ _id: m._id }, { $set: { followUp } });
  return { results, followUp };
}
