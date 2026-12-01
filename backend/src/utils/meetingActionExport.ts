import { toCsv, type Cell } from './interactCsv';
import { foldLine, icsStamp, icsText } from '../services/inviteIcs';
import type { ActionItem } from './meetingNotes';

/**
 * A meeting's action items taken somewhere else (controllers/
 * meetingActionsController.ts): a CSV for a spreadsheet or a task tool's
 * import, a calendar file, and the checklist text the page copies.
 *
 * Calendar: 'todo' writes VTODO items (Apple Reminders, Thunderbird, Outlook
 * tasks read them); 'hold' writes an all-day VEVENT on each due day, because
 * Google Calendar ignores VTODO (Fellow and Granola export holds for that
 * reason). Items without a due date are left out of a calendar file. UIDs are
 * stable per meeting and item, so importing again updates instead of
 * doubling. Pure.
 */

export type IcsKind = 'todo' | 'hold';

export interface ExportMeta { meetingId: string; meetingName: string; meetingDay: string }

const dueCell = (a: ActionItem): string => a.due ?? '';

export function actionsCsv(actions: ReadonlyArray<ActionItem>, meta: ExportMeta): string {
  const rows: Cell[][] = [['Action item', 'Owner', 'Due', 'Done', 'Said', 'Meeting', 'Meeting day']];
  for (const a of actions) rows.push([a.text, a.owner ?? '', dueCell(a), a.done ? 'yes' : 'no', a.dueText ?? '', meta.meetingName, meta.meetingDay]);
  return toCsv(rows);
}

/** yyyy-mm-dd -> yyyymmdd; the next day for an all-day event's exclusive end. */
const icsDay = (day: string): string => day.replace(/-/g, '');
function nextDay(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10).replace(/-/g, '');
}

function itemLines(a: ActionItem, kind: IcsKind, meta: ExportMeta, now: number): string[] {
  const due = a.due as string;
  const uid = `${meta.meetingId}-${a.id}-${kind}@cue`;
  const desc = `From the meeting "${meta.meetingName}" on ${meta.meetingDay}.${a.owner ? ` Owner: ${a.owner}.` : ''}`;
  const title = a.owner && kind === 'hold' ? `${a.text} (${a.owner})` : a.text;
  const common = [`UID:${uid}`, `DTSTAMP:${icsStamp(now)}`, `SUMMARY:${icsText(title)}`, `DESCRIPTION:${icsText(desc)}`];
  if (kind === 'todo') {
    return ['BEGIN:VTODO', ...common, `DUE;VALUE=DATE:${icsDay(due)}`, `STATUS:${a.done ? 'COMPLETED' : 'NEEDS-ACTION'}`, 'END:VTODO'];
  }
  return ['BEGIN:VEVENT', ...common, `DTSTART;VALUE=DATE:${icsDay(due)}`, `DTEND;VALUE=DATE:${nextDay(due)}`, 'TRANSP:TRANSPARENT', 'END:VEVENT'];
}

/** The calendar file; done items are left out of holds (nothing to block time for). */
export function actionsIcs(actions: ReadonlyArray<ActionItem>, kind: IcsKind, meta: ExportMeta, now = Date.now()): string {
  const items = actions.filter((a) => a.due && (kind === 'todo' || !a.done));
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Cue//Meeting action items//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(`${meta.meetingName} action items`)}`,
    ...items.flatMap((a) => itemLines(a, kind, meta, now)),
    'END:VCALENDAR',
  ];
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}

export function countInIcs(actions: ReadonlyArray<ActionItem>, kind: IcsKind): number {
  return actions.filter((a) => a.due && (kind === 'todo' || !a.done)).length;
}

/** A file name from the meeting's name: letters, digits and dashes only. */
export function exportFileName(meetingName: string, ext: 'csv' | 'ics'): string {
  const base = meetingName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'meeting';
  return `${base}-action-items.${ext}`;
}
