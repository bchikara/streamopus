import Queue from 'bull';
import Meeting from '../models/Meeting';
import { sendMeetingReminder, type ReminderJob } from '../services/meetingReminderSend';
import { monitorQueue } from '../services/monitoring/jobs';
import { reminderJobId } from '../utils/meetingReminderRules';
import { logger } from '../utils/logger';
import { redisOptions } from '../config/redis';
import { workOn } from '../config/processRole';

/**
 * Action item reminders (services/meetingReminders.ts sets them,
 * services/meetingReminderSend.ts sends them). One delayed job per reminder,
 * named after the meeting, the item and the time, so queuing it again (boot
 * recovery, a repeated toggle) does nothing. Moving or dropping a reminder
 * removes its waiting job; the send also re-checks the meeting, so a job that
 * slipped through for a changed item sends nothing.
 */

export const meetingReminderQueue = new Queue<ReminderJob>('meeting-reminders', {
  redis: redisOptions(),
});

export async function scheduleMeetingReminder(meetingId: string, r: { actionId: string; at: Date }, now = Date.now()): Promise<void> {
  const at = new Date(r.at).getTime();
  await meetingReminderQueue.add(
    { meetingId, actionId: r.actionId, at },
    { jobId: reminderJobId(meetingId, r), delay: Math.max(0, at - now), attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: 500, removeOnFail: 200 },
  );
}

export async function unscheduleMeetingReminder(meetingId: string, r: { actionId: string; at: Date }): Promise<void> {
  const job = await meetingReminderQueue.getJob(reminderJobId(meetingId, r)).catch(() => null);
  if (job && !(await job.isActive().catch(() => false))) await job.remove().catch(() => undefined);
}

/** A meeting back from the Trash: its reminder job again, even when a finished run of it is still kept under the same id. */
export async function rescheduleMeetingReminder(meetingId: string, r: { actionId: string; at: Date }, now = Date.now()): Promise<void> {
  const old = await meetingReminderQueue.getJob(reminderJobId(meetingId, r)).catch(() => null);
  if (old && !(await old.isActive().catch(() => false))) await old.remove().catch(() => undefined);
  await scheduleMeetingReminder(meetingId, r, now);
}

const watch = monitorQueue(meetingReminderQueue);

workOn(meetingReminderQueue).process(2, watch(async (job) => sendMeetingReminder(job.data)));

meetingReminderQueue.on('failed', (job, err) => {
  logger.error('Meeting reminder job failed', { meetingId: job?.data?.meetingId, error: err.message });
});

meetingReminderQueue.on('error', (error) => {
  logger.error('Meeting reminder queue error', error);
});

/** After a restart (or a wiped Redis): every reminder not sent yet gets its job back; one already queued is not doubled. */
export async function recoverMeetingReminders(now = Date.now()): Promise<number> {
  const rows = await Meeting.find({ reminders: { $elemMatch: { sentAt: { $exists: false }, at: { $gte: new Date(now - 12 * 3600_000) } } } })
    .select('reminders').lean<Array<{ _id: unknown; reminders: Array<{ actionId: string; at: Date; sentAt?: Date }> }>>();
  let n = 0;
  for (const m of rows) {
    for (const r of m.reminders.filter((x) => !x.sentAt)) {
      await scheduleMeetingReminder(String(m._id), r, now).then(() => { n++; }, (e: Error) => logger.warn('Meeting reminder recovery failed', { error: e.message }));
    }
  }
  return n;
}
