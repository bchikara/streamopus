import type { NoteItem, NoteLine, WrittenNotes } from './meetingNotes';

/**
 * Breakout rooms in a meeting's notes (live-large-meetings phase 2). A line
 * said in a breakout room carries the room's name (services/meetingLive.ts);
 * the notes after the call say which room each decision and action item came
 * from, and the summary ends with who talked in which room. Teams' meeting
 * recap labels each breakout room the same way. Pure:
 * __checks__/meeting-notes-rooms.check.ts.
 */

export interface RoomTalk { room: string; people: string[] }

/** The rooms people talked in, in the order they were first heard, each with its speakers in order. */
export function roomsOf(lines: ReadonlyArray<NoteLine>): RoomTalk[] {
  const out: RoomTalk[] = [];
  for (const l of lines) {
    if (!l.room) continue;
    let r = out.find((x) => x.room === l.room);
    if (!r) { r = { room: l.room, people: [] }; out.push(r); }
    if (!r.people.includes(l.name)) r.people.push(l.name);
  }
  return out;
}

/** "Breakout rooms: Design (Ana, Ben); Ops (Cara)." or '' when nobody talked in one. */
export function roomsSentence(lines: ReadonlyArray<NoteLine>): string {
  const rooms = roomsOf(lines);
  if (!rooms.length) return '';
  return `Breakout rooms: ${rooms.map((r) => `${r.room} (${r.people.join(', ')})`).join('; ')}.`;
}

function tag<T extends NoteItem>(item: T, roomOfLine: ReadonlyMap<string, string>): T {
  const room = item.lineId ? roomOfLine.get(item.lineId) : undefined;
  const rest: T = { ...item };
  delete rest.room;
  return room ? { ...rest, room } : rest;
}

/**
 * Each item gets the room of the line it came from (or none, from the main
 * room). With `summary`, the rooms sentence is added once to the summary.
 */
export function withRooms(notes: WrittenNotes, lines: ReadonlyArray<NoteLine>, opts: { summary: boolean }): WrittenNotes {
  const roomOfLine = new Map<string, string>();
  for (const l of lines) if (l.room) roomOfLine.set(l.id, l.room);
  const sentence = opts.summary ? roomsSentence(lines) : '';
  const summary = sentence && !notes.summary.includes(sentence) ? [notes.summary, sentence].filter(Boolean).join(' ') : notes.summary;
  return {
    summary,
    decisions: notes.decisions.map((d) => tag(d, roomOfLine)),
    actions: notes.actions.map((a) => tag(a, roomOfLine)),
  };
}
