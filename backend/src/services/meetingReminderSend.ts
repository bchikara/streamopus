import Meeting, { type IMeetingNotes, type IMeetingReminder } from '../models/Meeting';
import User from '../models/User';
import { EmailSuppressedError, sendDeps, sendEmail } from './emailService';
import { unsubscribeUrlOf } from './email/prepare';
import { appUrl } from './email/links';
import { meetingReminderMail } from './email/templates/meeting';
import { dayLabelIn, hostOf, meetingZone } from './meetingFollowUp';
import { logger } from '../utils/logger';
import { meetingAutomationOf } from './billing/meetingSeats';

/**
 * Sends one due-date reminder (queues/meetingReminderQueue.ts runs it at the
 * reminder's time). It goes only while the item is still open, still due that
 * day and still owned by the same person; the reminder is claimed with an
 * atomic update first so a retried or doubled job never sends twice. A
 * reminder more than 12 hours late (the server was down all day) is dropped
 * instead of arriving the evening after.
 */

export interface ReminderJob { meetingId: string; actionId: string; at: number }
export type ReminderOutcome = 'sent' | 'gone' | 'changed' | 'late' | 'taken' | 'no-owner' | 'stopped' | 'read-only';

const LATE_MS = 12 * 3600_000;

interface Row { _id: unknown; userId: unknown; sessionId: unknown; workspaceId?: unknown; name: string; startedAt: Date; notes?: IMeetingNotes; reminders: IMeetingReminder[] }

const pull = (meetingId: string, actionId: string, at: Date) =>
  Meeting.updateOne({ _id: meetingId }, { $pull: { reminders: { actionId, at, sentAt: { $exists: false } } } });

export async function sendMeetingReminder(job: ReminderJob, now = Date.now()): Promise<ReminderOutcome> {
  const at = new Date(job.at);
  const m = await Meeting.findById(job.meetingId).select('userId sessionId workspaceId name startedAt notes reminders').lean<Row>();
  const r = m?.reminders.find((x) => x.actionId === job.actionId && new Date(x.at).getTime() === job.at && !x.sentAt);
  if (!m || !r) return 'gone';
  const a = m.notes?.actions.find((x) => x.id === r.actionId);
  if (!a || a.done || a.due !== r.due || a.ownerUserId !== r.ownerUserId) { await pull(job.meetingId, job.actionId, at); return 'changed'; }
  if (now - job.at > LATE_MS) { await pull(job.meetingId, job.actionId, at); return 'late'; }
  // A read-only payer (or none) gets nothing sent on its own: dropped quietly, no retry (services/billing/meetingSeats.ts).
  if ((await meetingAutomationOf(m)) === 'none') {
    logger.info('Meeting reminder skipped: the payer is read-only', { meetingId: job.meetingId });
    await pull(job.meetingId, job.actionId, at);
    return 'read-only';
  }
  const owner = await User.findById(r.ownerUserId).select('email provider').lean<{ email?: string; provider?: string }>();
  if (!owner?.email || owner.provider === 'guest') { await pull(job.meetingId, job.actionId, at); return 'no-owner'; }
  const claimed = await Meeting.updateOne(
    { _id: m._id, reminders: { $elemMatch: { actionId: r.actionId, at, sentAt: { $exists: false } } } },
    { $set: { 'reminders.$.sentAt': new Date(now) } },
  );
  if (claimed.modifiedCount !== 1) return 'taken';
  const [host, zone] = await Promise.all([hostOf(m), meetingZone(m.sessionId)]);
  const unsubscribe = { t: 'meeting' as const, email: owner.email };
  const mail = meetingReminderMail({
    host: host.name, meeting: m.name, day: dayLabelIn(new Date(m.startedAt), zone), item: a.text,
    link: appUrl(`/dashboard/library/meeting/${String(m._id)}`), stopLink: unsubscribeUrlOf(sendDeps(), unsubscribe),
  });
  try {
    await sendEmail({ kind: 'meeting_reminder', to: owner.email, ...mail, unsubscribe, ...(host.email ? { replyTo: host.email } : {}) });
    return 'sent';
  } catch (error) {
    if (error instanceof EmailSuppressedError) return 'stopped';
    // Not sent: release the claim so the job's retry can send it.
    await Meeting.updateOne({ _id: m._id, 'reminders.actionId': r.actionId, 'reminders.at': at }, { $unset: { 'reminders.$.sentAt': 1 } });
    logger.warn('Meeting reminder not sent', { meetingId: job.meetingId, error: (error as Error).message });
    throw error;
  }
}
