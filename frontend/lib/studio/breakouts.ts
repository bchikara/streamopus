/**
 * Breakout rooms on the client (server rules: backend/src/utils/breakouts.ts).
 * The server sends each person their own view; these helpers read it.
 * Pure so they are checkable without a browser (__checks__/breakouts.check.mjs).
 */

export type BreakoutPhase = 'draft' | 'open' | 'closing';

export interface BreakoutRoomView { id: string; name: string; count: number }
export interface BreakoutBroadcast { id: string; text: string; at: number }
export interface PresentGuest { userId: string; name: string }

export interface BreakoutView {
  sessionId: string;
  phase: BreakoutPhase;
  rooms: BreakoutRoomView[];
  allowChoose: boolean;
  cap: number;
  durationMs: number | null;
  endsAt: number | null;
  closingEndsAt: number | null;
  broadcast: BreakoutBroadcast | null;
  myRoomId: string | null;
  myLivekitRoom: string | null;
  myRoomPeople: string[];
  /** Everyone away in some breakout room (ids only); older servers leave it out. */
  away?: string[];
  crew: boolean;
  /** Crew only. */
  assign?: Record<string, string>;
  visiting?: Record<string, string>;
  guests?: PresentGuest[];
  mainLive?: boolean;
}

const PHASES: readonly string[] = ['draft', 'open', 'closing'];

/** The server's view, or null when there are no rooms or it is not readable. */
export function parseView(raw: unknown): BreakoutView | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Partial<BreakoutView>;
  if (typeof v.sessionId !== 'string' || !PHASES.includes(String(v.phase)) || !Array.isArray(v.rooms)) return null;
  if (!Array.isArray(v.myRoomPeople)) return null;
  return v as BreakoutView;
}

/** "4:05", "0:59"; never negative. */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function roomName(view: BreakoutView | null, roomId: string | null): string {
  if (!view || !roomId) return 'the main room';
  return view.rooms.find((r) => r.id === roomId)?.name ?? 'a breakout room';
}

/** The LiveKit room to be in: the breakout's, or the session's own (main) room. */
export function targetRoom(view: BreakoutView | null, sessionId: string): string {
  return view?.myLivekitRoom ?? sessionId;
}

/** The short line shown while moving. */
export function movingLine(view: BreakoutView | null): string {
  return view?.myRoomId ? `Moving you to ${roomName(view, view.myRoomId)}` : 'Moving you back to the main room';
}

/** The countdown line while rooms close, or null. */
export function closingLine(view: BreakoutView | null, now: number): string | null {
  if (!view || view.phase !== 'closing' || view.closingEndsAt === null) return null;
  return `Everyone returns to the main room in ${clockText(view.closingEndsAt - now)}`;
}

/** Time left on the rooms' timer, or null when there is no timer running. */
export function timerLeft(view: BreakoutView | null, now: number): number | null {
  if (!view || view.phase !== 'open' || view.endsAt === null) return null;
  return Math.max(0, view.endsAt - now);
}

/** Can this guest pick a room now? */
export function canChoose(view: BreakoutView | null): boolean {
  return Boolean(view && !view.crew && view.allowChoose && view.phase !== 'closing');
}

export const roomFull = (view: BreakoutView, room: BreakoutRoomView): boolean => room.count >= view.cap && view.myRoomId !== room.id;

export interface RoomGroup { roomId: string | null; name: string; people: PresentGuest[] }

/** Crew's "who is where": the main room first, then each room, with the guests in it. */
export function whoIsWhere(view: BreakoutView): RoomGroup[] {
  const guests = view.guests ?? [];
  const assign = view.assign ?? {};
  const main: RoomGroup = { roomId: null, name: 'Main room', people: guests.filter((g) => !assign[g.userId]) };
  const rooms = view.rooms.map((r) => ({ roomId: r.id, name: r.name, people: guests.filter((g) => assign[g.userId] === r.id) }));
  return [main, ...rooms];
}

/** A broadcast this person has not seen yet. */
export function freshBroadcast(view: BreakoutView | null, seen: ReadonlySet<string>): BreakoutBroadcast | null {
  const b = view?.broadcast;
  return b && !seen.has(b.id) ? b : null;
}

/**
 * Crew only: who is away from the main room in a breakout, and in which room
 * ("In Design" in People; their main-room tile is hidden, it would be empty).
 * Guests assigned to a room and crew visiting one. Nothing while rooms are a
 * draft (nobody has moved yet) or for a guest's own view.
 */
export function awayFromMain(view: BreakoutView | null): Map<string, string> {
  const away = new Map<string, string>();
  if (!view || !view.crew || view.phase === 'draft') return away;
  const name = (roomId: string) => view.rooms.find((r) => r.id === roomId)?.name;
  const add = (pairs: Record<string, string> | undefined) => Object.entries(pairs ?? {}).forEach(([userId, roomId]) => {
    const room = name(roomId);
    if (room) away.set(userId, room);
  });
  add(view.assign);
  add(view.visiting);
  return away;
}

/** The main room's stage without the people away in breakouts. Same map back when nobody is away. */
export function withoutAway<T>(people: Map<string, T>, away: ReadonlyMap<string, string>): Map<string, T> {
  if (away.size === 0 || ![...people.keys()].some((id) => away.has(id))) return people;
  return new Map([...people].filter(([id]) => !away.has(id)));
}

/** True while rooms are open or closing (people are, or may be, away from the main room). */
export const roomsRunning = (view: BreakoutView | null): boolean => Boolean(view && view.phase !== 'draft');

/**
 * A meeting's gallery during breakouts (live-large-meetings phase 2): in a
 * breakout room only the people in it; in the main room everyone except
 * those away in a room. The same map back when nothing is filtered.
 */
export function peopleHere<T>(people: Map<string, T>, view: BreakoutView | null): Map<string, T> {
  if (!roomsRunning(view) || !view) return people;
  if (view.myRoomId) {
    const mine = new Set(view.myRoomPeople);
    return [...people.keys()].every((id) => mine.has(id)) ? people : new Map([...people].filter(([id]) => mine.has(id)));
  }
  const away = new Set(view.away ?? []);
  if (away.size === 0 || ![...people.keys()].some((id) => away.has(id))) return people;
  return new Map([...people].filter(([id]) => !away.has(id)));
}

export interface RoomLine { roomId?: string }

/**
 * Display only: which of the lines this browser was sent to show while rooms
 * run (the room you are in, or the main room's when you are there); otherwise
 * every line, each turn labelled with its room (lib/meeting/files.ts
 * groupTurns). Who may read a room's lines at all is the server's rule: a
 * breakout line is only ever sent to the people in that room and the crew
 * (backend utils/meetingRoomLines.ts), so this never hides anything private.
 */
export function linesForRoom<L extends RoomLine>(lines: L[], view: BreakoutView | null): L[] {
  if (!roomsRunning(view) || !view) return lines;
  const here = view.myRoomId ?? null;
  const out = lines.filter((l) => (l.roomId ?? null) === here);
  return out.length === lines.length ? lines : out;
}

/** "Room 1".."Room n" for the setup form. */
export function defaultRoomNames(n: number): string[] {
  const count = Math.min(20, Math.max(1, Math.round(n)));
  return Array.from({ length: count }, (_, i) => `Room ${i + 1}`);
}
