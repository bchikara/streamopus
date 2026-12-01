import type { MemoryPerson } from './meetingMemory';

/**
 * "Last time with Sam": what a person's own memory says about the people in a
 * meeting about to start or running, and about earlier meetings of the same
 * series (tracker mtg-memory, Granola's "previous meetings with" pattern).
 * Built from their memory rows only, so it shows nothing they did not already
 * keep. Pure: utils/__checks__/meeting-memory.check.ts.
 */

export interface BriefRow {
  id: string;
  kind: string;
  text: string;
  about: MemoryPerson[];
  meetingId?: string;
  sessionId?: string;
  meetingName?: string;
  meetingAt?: Date;
  series?: string;
  lineId?: string;
  startMs?: number;
  owner?: string;
  ownerUserId?: string;
  due?: string;
  done?: boolean;
  /** When the row last changed: orders hand-written notes, which have no meeting date. */
  updatedAt?: string | Date;
}

export interface BriefItem { id: string; text: string; meetingId?: string; lineId?: string; startMs?: number; owner?: string; due?: string }
export interface BriefMeeting { meetingId: string; meetingName: string; meetingAt: string; summary: string; decisions: BriefItem[] }
export interface PersonBrief {
  userId: string;
  name: string;
  last: BriefMeeting | null;
  /** Open items they own, from any meeting with you. */
  theyOwe: BriefItem[];
  /** Open items you own from meetings they were in. */
  youOwe: BriefItem[];
  facts: BriefItem[];
}
export interface SeriesBrief { last: BriefMeeting; open: BriefItem[] }
export interface Brief { people: PersonBrief[]; series: SeriesBrief | null }

export interface BriefInput {
  ownerId: string;
  rows: ReadonlyArray<BriefRow>;
  /** The other people expected or in the room. */
  people: ReadonlyArray<{ userId: string; name: string }>;
  series?: string;
  sessionId?: string;
  /** The meeting running now: its own rows are not "last time". */
  exceptMeetingId?: string;
}

const MAX_PEOPLE = 4;
const itemOf = (r: BriefRow): BriefItem => ({ id: r.id, text: r.text, meetingId: r.meetingId, lineId: r.lineId, startMs: r.startMs, owner: r.owner, due: r.due });
const time = (r: BriefRow): number => new Date(r.meetingAt ?? r.updatedAt ?? 0).getTime();
const newestFirst = (a: BriefRow, b: BriefRow): number => time(b) - time(a);
const isOpen = (r: BriefRow): boolean => r.kind === 'commitment' && !r.done;

function meetingOf(rows: ReadonlyArray<BriefRow>, meetingId: string): BriefMeeting {
  const of = rows.filter((r) => r.meetingId === meetingId);
  const head = of[0];
  return {
    meetingId,
    meetingName: head?.meetingName ?? 'Meeting',
    meetingAt: head?.meetingAt ? new Date(head.meetingAt).toISOString() : '',
    summary: of.find((r) => r.kind === 'summary')?.text ?? '',
    decisions: of.filter((r) => r.kind === 'decision').slice(0, 3).map(itemOf),
  };
}

function lastMeetingId(rows: ReadonlyArray<BriefRow>): string | null {
  const latest = rows.filter((r) => r.meetingId).sort(newestFirst)[0];
  return latest?.meetingId ?? null;
}

function personBrief(input: BriefInput, rows: ReadonlyArray<BriefRow>, p: { userId: string; name: string }): PersonBrief | null {
  const about = rows.filter((r) => r.about.some((a) => a.userId === p.userId) || r.ownerUserId === p.userId);
  if (!about.length) return null;
  const lastId = lastMeetingId(about);
  const open = about.filter(isOpen).sort(newestFirst);
  return {
    userId: p.userId,
    name: p.name,
    last: lastId ? meetingOf(rows, lastId) : null,
    theyOwe: open.filter((r) => r.ownerUserId === p.userId).slice(0, 3).map(itemOf),
    youOwe: open.filter((r) => r.ownerUserId === input.ownerId).slice(0, 3).map(itemOf),
    facts: about.filter((r) => r.kind === 'person' || r.kind === 'note').sort(newestFirst).slice(0, 2).map(itemOf),
  };
}

function seriesBrief(input: BriefInput, rows: ReadonlyArray<BriefRow>): SeriesBrief | null {
  if (!input.series && !input.sessionId) return null;
  const of = rows.filter((r) => r.meetingId && ((input.series && r.series === input.series) || (input.sessionId && r.sessionId === input.sessionId)));
  const lastId = lastMeetingId(of);
  if (!lastId) return null;
  return { last: meetingOf(rows, lastId), open: of.filter(isOpen).sort(newestFirst).slice(0, 6).map(itemOf) };
}

export function composeBrief(input: BriefInput): Brief {
  const rows = input.rows.filter((r) => !input.exceptMeetingId || r.meetingId !== input.exceptMeetingId).slice().sort(newestFirst);
  const people: PersonBrief[] = [];
  for (const p of input.people) {
    if (p.userId === input.ownerId || people.length >= MAX_PEOPLE) continue;
    const b = personBrief(input, rows, p);
    if (b) people.push(b);
  }
  return { people, series: seriesBrief(input, rows) };
}

export const briefIsEmpty = (b: Brief): boolean => !b.series && b.people.length === 0;
