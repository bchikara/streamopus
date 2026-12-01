import Meeting, { type IMeeting, type IMeetingReminder } from '../models/Meeting';
import User from '../models/User';
import { autoNotes } from './meetingNotesStore';
import { meetingZone } from './meetingFollowUp';
import { scheduleMeetingReminder, unscheduleMeetingReminder } from '../queues/meetingReminderQueue';
import { canRemind, reconcileReminders, type RemindRefusal } from '../utils/meetingReminderRules';
import { logger } from '../utils/logger';

/**
 * Due-date reminders on action items (utils/meetingReminderRules.ts says when
 * and what an edit changes). Off by default: the host turns one on per item.
 * Each reminder is stored on the meeting and has one delayed job
 * (queues/meetingReminderQueue.ts). Every change to the notes calls
 * syncReminders, which moves or drops reminders whose item changed.
 */

type MeetingDoc = Pick<IMeeting, '_id' | 'sessionId' | 'lines' | 'people' | 'startedAt' | 'notes' | 'reminders'>;

export interface ReminderView { actionId: string; at: string; sentAt?: string }

export const reminderViews = (rs: ReadonlyArray<IMeetingReminder>): ReminderView[] =>
  rs.map((r) => ({ actionId: r.actionId, at: new Date(r.at).toISOString(), ...(r.sentAt ? { sentAt: new Date(r.sentAt).toISOString() } : {}) }));

export type SetReminderRefusal = RemindRefusal | 'guest-owner';

/** Turns a reminder on or off. Returns the meeting's reminders, or why it cannot be turned on. */
export async function setReminder(m: MeetingDoc, actionId: string, on: boolean): Promise<IMeetingReminder[] | SetReminderRefusal> {
  const id = String(m._id);
  const existing = (m.reminders ?? []).filter((r) => r.actionId === actionId && !r.sentAt);
  if (!on) {
    await Meeting.updateOne({ _id: m._id }, { $pull: { reminders: { actionId, sentAt: { $exists: false } } } });
    await Promise.all(existing.map((r) => unscheduleMeetingReminder(id, r)));
    return (m.reminders ?? []).filter((r) => !(r.actionId === actionId && !r.sentAt));
  }
  // Reminders point at stored items: notes still read from the transcript are stored first (as a tick does).
  if (!m.notes?.writtenAt) {
    const notes = autoNotes(m);
    await Meeting.updateOne({ _id: m._id, 'notes.writtenAt': { $exists: false } }, { $set: { notes } });
    m.notes = notes;
  }
  const a = m.notes?.actions.find((x) => x.id === actionId);
  const when = canRemind(a, await meetingZone(m.sessionId));
  if (typeof when === 'string') return when;
  const owner = await User.findById(a?.ownerUserId).select('email provider').lean<{ email?: string; provider?: string }>();
  if (!owner?.email || owner.provider === 'guest') return 'guest-owner';
  if (existing.some((r) => new Date(r.at).getTime() === when.at.getTime())) return m.reminders;
  const reminder: IMeetingReminder = { actionId, ownerUserId: String(a?.ownerUserId), due: String(a?.due), at: when.at };
  const next = [...(m.reminders ?? []).filter((r) => r.actionId !== actionId), reminder];
  await Meeting.updateOne({ _id: m._id }, { $set: { reminders: next } });
  await Promise.all(existing.map((r) => unscheduleMeetingReminder(id, r)));
  await scheduleMeetingReminder(id, reminder);
  return next;
}

/** After the notes changed: moves reminders whose due day moved, drops ones whose item is done, gone or reassigned. */
export async function syncReminders(meetingId: unknown): Promise<void> {
  try {
    const m = await Meeting.findById(meetingId).select('sessionId notes reminders').lean<Pick<IMeeting, '_id' | 'sessionId' | 'notes' | 'reminders'>>();
    if (!m?.reminders?.length) return;
    const changes = reconcileReminders(m.notes?.actions ?? [], m.reminders, await meetingZone(m.sessionId));
    if (!changes.drop.length && !changes.add.length) return;
    const id = String(m._id);
    await Meeting.updateOne({ _id: m._id }, { $set: { reminders: [...changes.keep, ...changes.add] } });
    await Promise.all(changes.drop.filter((r) => !r.sentAt).map((r) => unscheduleMeetingReminder(id, r)));
    await Promise.all(changes.add.map((r) => scheduleMeetingReminder(id, r)));
  } catch (error) {
    // The send re-checks the item, so a reminder left behind here still never goes for a changed item.
    logger.warn('Meeting reminder sync failed', { error: (error as Error).message });
  }
}

export const REMINDER_REFUSAL_GUEST = 'The owner joined as a guest and has no email. Pick an owner with a Cue account.';
