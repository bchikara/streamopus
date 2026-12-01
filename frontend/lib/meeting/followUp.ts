/**
 * Meeting follow-ups as the page shows them (backend
 * controllers/meetingFollowUpController.ts): the follow-up email, due-date
 * reminders on action items, and the action items taken elsewhere. Pure, so
 * __checks__/follow-up-view.check.mjs runs it with nothing started.
 */

export interface Recipient { userId: string; name: string; canEmail: boolean; why?: string }
export interface FollowUpDraft { subject: string; body: string; to: string[] }
export interface SavedFollowUp extends FollowUpDraft { source: 'template' | 'ai' | 'edited'; savedAt: string; sentAt?: string; sentTo?: string[] }
export interface ReminderView { actionId: string; at: string; sentAt?: string }
export type SendStatus = 'sent' | 'stopped' | 'failed';
export interface SendResult { userId: string; name: string; status: SendStatus }

/** Only what the reminder rules read from an action item. */
export interface RemindableItem { id: string; text: string; owner?: string; ownerUserId?: string; due?: string; done: boolean }

/** "Fri, Dec 4" for a yyyy-mm-dd day, read as that calendar day wherever the viewer is. */
function dayLabel(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  if (!y || !m || !d) return day;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** The draft the editor opens with: the saved one, else the one written from the notes, sent to everyone who can get it. */
export function startingDraft(saved: SavedFollowUp | null, fromNotes: { subject: string; body: string }, defaultTo: string[]): FollowUpDraft {
  return saved ? { subject: saved.subject, body: saved.body, to: saved.to } : { ...fromNotes, to: defaultTo };
}

export function toggleRecipient(to: ReadonlyArray<string>, userId: string): string[] {
  return to.includes(userId) ? to.filter((x) => x !== userId) : [...to, userId];
}

/** Why Send is not ready, or null when it is. */
export function sendBlocker(d: FollowUpDraft): string | null {
  if (!d.to.length) return 'Pick at least one person';
  if (!d.subject.trim()) return 'Add a subject';
  if (!d.body.trim()) return 'Write the message';
  return null;
}

export const sendLabel = (n: number): string => (n === 1 ? 'Send to 1 person' : `Send to ${n} people`);

const names = (xs: ReadonlyArray<SendResult>): string => xs.map((x) => x.name).join(', ');

/** One calm line after Send: who got it, and who did not and why. */
export function sendSummary(results: ReadonlyArray<SendResult>): string {
  const sent = results.filter((r) => r.status === 'sent');
  const stopped = results.filter((r) => r.status === 'stopped');
  const failed = results.filter((r) => r.status === 'failed');
  const parts: string[] = [];
  if (sent.length) parts.push(`Sent to ${names(sent)}.`);
  if (stopped.length) parts.push(`Not sent to ${names(stopped)}: they turned off meeting emails.`);
  if (failed.length) parts.push(`Could not reach ${names(failed)}. Try again in a moment.`);
  return parts.join(' ') || 'Nothing was sent.';
}

/** "Sent Nov 25, 3:04 PM to 2 people" under the heading. */
export function sentLine(f: Pick<SavedFollowUp, 'sentAt' | 'sentTo'> | null): string {
  if (!f?.sentAt) return 'Not sent yet. Nothing goes out until you press Send.';
  const when = new Date(f.sentAt).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const n = f.sentTo?.length ?? 0;
  return `Sent ${when} to ${n === 1 ? '1 person' : `${n} people`}. Edit and send again any time.`;
}

/** Why an item cannot have a reminder (the same rules the server keeps), or null. */
export function reminderBlocker(a: RemindableItem, today: string): string | null {
  if (a.done) return 'Done, no reminder needed';
  if (!a.due) return 'Give it a due date to set a reminder';
  if (!a.ownerUserId) return 'Pick an owner to set a reminder';
  if (a.due < today) return 'The due day has passed';
  return null;
}

/** The bell's label: what turning it on does, or what is set. */
export function reminderLabel(a: RemindableItem, r: ReminderView | undefined): string {
  const who = a.owner ?? 'the owner';
  if (r?.sentAt) return `Reminder sent to ${who}`;
  if (r) return `Reminder on: emails ${who} at 9:00 on ${a.due ? dayLabel(a.due) : 'the due day'}. Turn off`;
  return `Remind ${who} by email at 9:00 on ${a.due ? dayLabel(a.due) : 'the due day'}`;
}

/** Today as yyyy-mm-dd in the viewer's own calendar. */
export function todayIso(now = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

const flat = (s: string): string => s.replace(/\r?\n+/g, ' ').trim();

/** The action items as a Markdown checklist (GitHub, Notion, Obsidian and Linear paste it as to-dos). */
export function checklistMarkdown(title: string, items: ReadonlyArray<RemindableItem>): string {
  const lines = items.map((a) => {
    const bits = [flat(a.text), a.owner ? `@${flat(a.owner)}` : '', a.due ? `(due ${dayLabel(a.due)})` : ''].filter(Boolean);
    return `- [${a.done ? 'x' : ' '}] ${bits.join(' ')}`;
  });
  return `## Action items: ${flat(title)}\n\n${lines.length ? lines.join('\n') : '_None recorded._'}\n`;
}

/**
 * Task tools designed but not connected on this server: the menu lists them
 * so people know they are coming, and none of them pretends to work.
 */
export const TASK_TOOLS = ['Linear', 'Asana', 'Notion', 'Jira'] as const;
export const TASK_TOOL_NOTE = 'Not available yet';

export type ExportChoice = 'ics-todo' | 'ics-hold' | 'csv';

export function exportPath(meetingId: string, c: ExportChoice): string {
  if (c === 'csv') return `/api/meetings/${meetingId}/actions/export?format=csv`;
  return `/api/meetings/${meetingId}/actions/export?format=ics&calendar=${c === 'ics-hold' ? 'hold' : 'todo'}`;
}

/** What to say when an export has nothing in it (a calendar file needs due dates). */
export function emptyExportLine(c: ExportChoice): string {
  return c === 'csv' ? 'There are no action items to export yet.' : c === 'ics-hold' ? 'No open action items have a due date, so there is nothing to put on a calendar.' : 'No action items have a due date, so there is nothing to put on a calendar.';
}
