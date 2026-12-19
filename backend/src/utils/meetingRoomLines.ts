/**
 * Who may read a meeting's transcript lines once breakout rooms are used
 * (live-large-meetings phase 2, security review 2026-12-18). Zoom's rule: what
 * is said in a breakout room reaches the people in that room, and the host
 * (here also co-hosts); someone who moves into a room hears it from then on,
 * never its earlier history.
 *
 * Each breakout line is saved with its `audience`: the people in that room
 * when it was said (utils/breakouts.ts peopleIn). The audience never leaves
 * the server. Main-room lines have none and are everyone's, as before.
 *
 * Applied to the live push (services/meetingLive.ts), the live and the
 * after-call transcript reads (controllers/meetingController.ts), the live
 * assistant (services/meetingAssistant.ts), note items and search
 * (services/meetingHits.ts). Pure: __checks__/meeting-room-lines.check.ts.
 */

export interface RoomScopedLine { id: string; roomId?: string; audience?: string[] }

/** May this person read this line? The crew (host, co-hosts) read every line. */
export function mayRead(line: RoomScopedLine, userId: string, crew: boolean): boolean {
  if (crew || !line.roomId) return true;
  return Array.isArray(line.audience) && line.audience.includes(userId);
}

/**
 * A line as it is sent to a browser: a plain object without the audience. A
 * Mongoose subdocument is turned into plain data first (spreading one would
 * copy its internals, its parent and so every other line).
 */
export function publicLine<L extends RoomScopedLine>(line: L): Omit<L, 'audience'> {
  const doc = line as L & { toObject?: () => L };
  const out: L = typeof doc.toObject === 'function' ? doc.toObject() : { ...line };
  delete out.audience;
  return out;
}

/** The lines this person may read, as sent to a browser. */
export function linesFor<L extends RoomScopedLine>(lines: ReadonlyArray<L>, userId: string, crew: boolean): Array<Omit<L, 'audience'>> {
  return lines.filter((l) => mayRead(l, userId, crew)).map(publicLine);
}

interface Item { lineId?: string; room?: string }

/**
 * Note items for this person: an item that came from a breakout line they
 * could not read is left out. Items from the main room, or written by hand
 * without a line, stay.
 */
export function itemsFor<T extends Item>(items: ReadonlyArray<T>, lines: ReadonlyArray<RoomScopedLine>, userId: string, crew: boolean): T[] {
  if (crew) return [...items];
  const hidden = new Set(lines.filter((l) => !mayRead(l, userId, false)).map((l) => l.id));
  return items.filter((x) => !(x.lineId && hidden.has(x.lineId)));
}

/** True when some line is hidden from this person (the notes then leave out the rooms sentence too). */
export function hidesAny(lines: ReadonlyArray<RoomScopedLine>, userId: string, crew: boolean): boolean {
  return !crew && lines.some((l) => !mayRead(l, userId, false));
}

/** Where a new breakout line is pushed live: each person in the room, and the crew room. */
export function pushTargets(sessionId: string, line: RoomScopedLine): string[] {
  if (!line.roomId) return [`studio:${sessionId}`];
  return [...new Set(line.audience ?? [])].map((u) => `user:${u}`).concat(`studio:${sessionId}:control`);
}
