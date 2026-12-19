import type { ActionItem } from './meetingNotes';

/**
 * When an action item's reminder goes, and what changes to the stored
 * reminders an edit of the notes makes (services/meetingReminders.ts). Pure.
 *
 * A reminder goes at 9:00 on the due day in the meeting's time zone (the
 * session's), to the item's owner. It is dropped when the item is ticked
 * done, deleted, loses its due date or changes owner, and moved when the due
 * day changes. A reminder already sent stays as a record while the item is
 * unchanged.
 */

export const REMINDER_HOUR = 9;

export interface StoredReminder { actionId: string; ownerUserId: string; due: string; at: Date; sentAt?: Date }

/** Milliseconds a zone is ahead of UTC at an instant (negative west of Greenwich). */
export function zoneOffsetMs(at: Date, timeZone: string): number {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(at);
  } catch { return 0; }
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const asUtc = Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'));
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** 9:00 on the day in the zone, as an instant. An unknown zone counts as UTC. */
export function reminderAt(day: string, timeZone: string, hour = REMINDER_HOUR): Date {
  const [y, m, d] = day.split('-').map(Number);
  const wall = Date.UTC(y, m - 1, d, hour, 0, 0);
  let at = wall - zoneOffsetMs(new Date(wall), timeZone);
  // Once more, in case the guess crossed a daylight-saving change.
  at = wall - zoneOffsetMs(new Date(at), timeZone);
  return new Date(at);
}

export const reminderJobId = (meetingId: string, r: Pick<StoredReminder, 'actionId' | 'at'>): string =>
  `mtg-rem-${meetingId}-${r.actionId}-${new Date(r.at).getTime()}`;

export type RemindRefusal = 'no-item' | 'done' | 'no-due' | 'no-owner' | 'past';

/** Whether an item can have a reminder now, and when it would go. */
export function canRemind(a: ActionItem | undefined, timeZone: string, now = Date.now()): { at: Date } | RemindRefusal {
  if (!a) return 'no-item';
  if (a.done) return 'done';
  if (!a.due) return 'no-due';
  if (!a.ownerUserId) return 'no-owner';
  const at = reminderAt(a.due, timeZone);
  return at.getTime() <= now ? 'past' : { at };
}

export interface ReminderChanges { keep: StoredReminder[]; drop: StoredReminder[]; add: StoredReminder[] }

/** What the stored reminders become after the notes changed. */
export function reconcileReminders(
  actions: ReadonlyArray<ActionItem>, reminders: ReadonlyArray<StoredReminder>, timeZone: string, now = Date.now(),
): ReminderChanges {
  const out: ReminderChanges = { keep: [], drop: [], add: [] };
  for (const r of reminders) {
    const a = actions.find((x) => x.id === r.actionId);
    const same = a && !a.done && a.due === r.due && a.ownerUserId === r.ownerUserId;
    if (same) { out.keep.push(r); continue; }
    out.drop.push(r);
    if (!a || a.done || !a.due || a.ownerUserId !== r.ownerUserId || a.due === r.due) continue;
    const next = canRemind(a, timeZone, now);
    if (typeof next !== 'string') out.add.push({ actionId: a.id, ownerUserId: r.ownerUserId, due: a.due, at: next.at });
  }
  return out;
}

export const REFUSAL_TEXT: Record<RemindRefusal, string> = {
  'no-item': 'That action item is gone',
  done: 'That item is already done',
  'no-due': 'Give the item a due date first',
  'no-owner': 'Pick an owner for the item first',
  past: 'The morning it is due has already passed',
};
