/**
 * Breakout rooms (Zoom's and Google Meet's pattern): the host or a producer
 * makes a few named rooms, assigns guests by hand or evenly, or lets them
 * choose; opens the rooms with an optional timer; and brings everyone back
 * with a 60 second countdown. Each room is its own LiveKit room whose name is
 * derived from the session, and the server hands a token for it only to the
 * guests assigned there and to the crew (host, producers) visiting.
 *
 * Nothing here is streamed or recorded: breakout rooms never get an egress,
 * and a take cannot start while rooms are open.
 *
 * Pure so every rule is checkable without a server (__checks__/breakouts.check.ts).
 */

export const BREAKOUT_LIMITS = { maxRooms: 20, nameMax: 40, maxMinutes: 240, closingMs: 60_000, broadcastMax: 200 } as const;

export type BreakoutPhase = 'draft' | 'open' | 'closing';
export type Role = 'host' | 'producer' | 'guest';

export interface BreakoutRoom { id: string; name: string }
export interface Broadcast { id: string; text: string; at: number }

export interface BreakoutState {
  sessionId: string;
  phase: BreakoutPhase;
  rooms: BreakoutRoom[];
  /** Guest user id -> room id. Not listed = main room. */
  assign: Record<string, string>;
  /** Host or producer user id -> the room they are visiting. */
  visiting: Record<string, string>;
  allowChoose: boolean;
  /** Timer length; null = no timer. */
  durationMs: number | null;
  openedAt: number | null;
  endsAt: number | null;
  /** Set while the "back in 60 s" countdown runs. */
  closingEndsAt: number | null;
  broadcast: Broadcast | null;
}

export type Outcome = { ok: true; state: BreakoutState } | { ok: false; message: string };

const ok = (state: BreakoutState): Outcome => ({ ok: true, state });
const no = (message: string): Outcome => ({ ok: false, message });

const SUFFIX = '--breakout-';
const ROOM_ID = /^r([1-9]|1[0-9]|20)$/;
const SESSION_ID = /^[0-9a-f]{24}$/;

/** The LiveKit room of one breakout: derived from the session, so it can never be another session's. */
export function breakoutRoomName(sessionId: string, roomId: string): string {
  return `${sessionId}${SUFFIX}${roomId}`;
}

/** The session and room a LiveKit room name points at, or null when it is not a breakout room. */
export function parseBreakoutRoomName(name: unknown): { sessionId: string; roomId: string } | null {
  if (typeof name !== 'string') return null;
  const at = name.indexOf(SUFFIX);
  if (at < 0) return null;
  const sessionId = name.slice(0, at);
  const roomId = name.slice(at + SUFFIX.length);
  return SESSION_ID.test(sessionId) && ROOM_ID.test(roomId) ? { sessionId, roomId } : null;
}

export const isCrew = (role: Role | null): boolean => role === 'host' || role === 'producer';

/** Actions on breakouts and who may take them. Guests only choose a room (when allowed) and read. */
export type BreakoutAction = 'sync' | 'setup' | 'assign' | 'move' | 'open' | 'visit' | 'broadcast' | 'bring-back' | 'close' | 'choose';

export function mayAct(role: Role | null, action: BreakoutAction): boolean {
  if (!role) return false;
  if (action === 'sync') return true;
  if (action === 'choose') return role === 'guest';
  return isCrew(role);
}

function clean(text: string, max: number): string {
  return Array.from(text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, max).join('');
}

/** Room names from the setup form: blanks become "Room N"; 1 to 20 rooms. */
export function normalizeRooms(raw: unknown): BreakoutRoom[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > BREAKOUT_LIMITS.maxRooms) return null;
  const rooms = raw.map((n, i) => ({ id: `r${i + 1}`, name: (typeof n === 'string' ? clean(n, BREAKOUT_LIMITS.nameMax) : '') || `Room ${i + 1}` }));
  return rooms;
}

/** Whole minutes from 1 to 240, or null for no timer. */
export function normalizeMinutes(raw: unknown): number | null {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null;
  return Math.min(BREAKOUT_LIMITS.maxMinutes, Math.max(1, Math.round(raw)));
}

export function createDraft(sessionId: string, rawRooms: unknown, opts: { allowChoose?: unknown; minutes?: unknown }): Outcome {
  const rooms = normalizeRooms(rawRooms);
  if (!rooms) return no(`Make between 1 and ${BREAKOUT_LIMITS.maxRooms} rooms.`);
  const minutes = normalizeMinutes(opts.minutes);
  return ok({
    sessionId, phase: 'draft', rooms, assign: {}, visiting: {}, allowChoose: opts.allowChoose === true,
    durationMs: minutes === null ? null : minutes * 60_000, openedAt: null, endsAt: null, closingEndsAt: null, broadcast: null,
  });
}

/** Change rooms and options of a draft, keeping assignments to rooms that still exist. */
export function updateDraft(state: BreakoutState, rawRooms: unknown, opts: { allowChoose?: unknown; minutes?: unknown }): Outcome {
  if (state.phase !== 'draft') return no('Rooms are open. Bring everyone back to change them.');
  const fresh = createDraft(state.sessionId, rawRooms, opts);
  if (!fresh.ok) return fresh;
  const ids = new Set(fresh.state.rooms.map((r) => r.id));
  const assign = Object.fromEntries(Object.entries(state.assign).filter(([, room]) => ids.has(room)));
  return ok({ ...fresh.state, assign });
}

/** Round robin: room sizes differ by at most one, in the order people are given. */
export function evenSplit(people: ReadonlyArray<string>, rooms: ReadonlyArray<BreakoutRoom>): Record<string, string> {
  const out: Record<string, string> = {};
  if (rooms.length === 0) return out;
  Array.from(new Set(people)).forEach((id, i) => { out[id] = rooms[i % rooms.length].id; });
  return out;
}

/** Everyone present split evenly; replaces earlier assignments of those people, keeps others. */
export function autoAssign(state: BreakoutState, guests: ReadonlyArray<string>): Outcome {
  if (guests.length === 0) return no('No guests are in the studio yet.');
  return ok({ ...state, assign: { ...state.assign, ...evenSplit(guests, state.rooms) } });
}

const hasRoom = (state: BreakoutState, roomId: unknown): roomId is string => typeof roomId === 'string' && state.rooms.some((r) => r.id === roomId);

/** Host or producer moves one guest to a room, or back to the main room (null). */
export function movePerson(state: BreakoutState, userId: string, roomId: string | null): Outcome {
  if (roomId !== null && !hasRoom(state, roomId)) return no('That room does not exist.');
  const assign = { ...state.assign };
  if (roomId === null) delete assign[userId];
  else assign[userId] = roomId;
  return ok({ ...state, assign });
}

export const countIn = (state: BreakoutState, roomId: string): number => Object.values(state.assign).filter((r) => r === roomId).length;

/** How many people one room takes when people choose: an even share, at least one. */
export function choiceCap(state: BreakoutState, guestCount: number): number {
  return Math.max(1, Math.ceil(Math.max(guestCount, 1) / Math.max(state.rooms.length, 1)));
}

/** A guest picks their own room, while choosing is on and the room has space. */
export function chooseRoom(state: BreakoutState, userId: string, roomId: unknown, guestCount: number): Outcome {
  if (!state.allowChoose) return no('The host assigns the rooms.');
  if (state.phase === 'closing') return no('Rooms are closing.');
  if (!hasRoom(state, roomId)) return no('That room does not exist.');
  if (state.assign[userId] === roomId) return ok(state);
  if (countIn(state, roomId) >= choiceCap(state, guestCount)) return no('That room is full. Pick another one.');
  return ok({ ...state, assign: { ...state.assign, [userId]: roomId } });
}

/** Open the rooms. Refused during a take: nothing in a breakout is recorded. */
export function openRooms(state: BreakoutState, now: number, recording: boolean): Outcome {
  if (state.phase !== 'draft') return no('Rooms are already open.');
  if (recording) return no('Stop recording before opening breakout rooms.');
  if (!state.allowChoose && Object.keys(state.assign).length === 0) return no('Assign people to rooms first.');
  return ok({ ...state, phase: 'open', openedAt: now, endsAt: state.durationMs === null ? null : now + state.durationMs, closingEndsAt: null });
}

/** "Bring everyone back": a 60 second countdown in every room, then all return to the main room. */
export function bringBack(state: BreakoutState, now: number): Outcome {
  if (state.phase === 'draft') return no('Rooms are not open.');
  if (state.phase === 'closing') return ok(state);
  return ok({ ...state, phase: 'closing', closingEndsAt: now + BREAKOUT_LIMITS.closingMs });
}

/**
 * The timer's state machine. open -> closing when the timer ends (the same
 * 60 s countdown as Bring everyone back); closing -> closed (null) when the
 * countdown ends. Applied on every read, so a restarted server catches up.
 */
export function tick(state: BreakoutState | null, now: number): { next: BreakoutState | null; changed: boolean } {
  if (!state) return { next: null, changed: false };
  if (state.phase === 'open' && state.endsAt !== null && now >= state.endsAt) {
    const closing = { ...state, phase: 'closing' as const, closingEndsAt: (state.endsAt ?? now) + BREAKOUT_LIMITS.closingMs };
    return now >= closing.closingEndsAt ? { next: null, changed: true } : { next: closing, changed: true };
  }
  if (state.phase === 'closing' && state.closingEndsAt !== null && now >= state.closingEndsAt) return { next: null, changed: true };
  return { next: state, changed: false };
}

/** When the next tick changes something, for the server's timer. */
export function nextDeadline(state: BreakoutState | null): number | null {
  if (!state) return null;
  if (state.phase === 'open') return state.endsAt;
  if (state.phase === 'closing') return state.closingEndsAt;
  return null;
}

/** Host or producer visits a room, or goes back to the main room (null). */
export function visitRoom(state: BreakoutState, userId: string, roomId: string | null): Outcome {
  if (state.phase === 'draft') return no('Open the rooms first.');
  if (roomId !== null && !hasRoom(state, roomId)) return no('That room does not exist.');
  const visiting = { ...state.visiting };
  if (roomId === null) delete visiting[userId];
  else visiting[userId] = roomId;
  return ok({ ...state, visiting });
}

export function setBroadcast(state: BreakoutState, raw: unknown, id: string, now: number): Outcome {
  if (state.phase === 'draft') return no('Open the rooms first.');
  const text = typeof raw === 'string' ? clean(raw, BREAKOUT_LIMITS.broadcastMax) : '';
  if (!text) return no('Write a message first.');
  return ok({ ...state, broadcast: { id, text, at: now } });
}

/** The room someone should be in now; null = the main room. Drafts move nobody. */
export function roomOf(state: BreakoutState | null, userId: string, role: Role | null): string | null {
  if (!state || state.phase === 'draft' || !role) return null;
  const roomId = isCrew(role) ? state.visiting[userId] : state.assign[userId];
  return roomId && hasRoom(state, roomId) ? roomId : null;
}

/**
 * Token scoping: may this person join this breakout room? Only while rooms
 * are open, only a room that exists, and a guest only the room they are in.
 */
export function mayJoinRoom(state: BreakoutState | null, userId: string, role: Role | null, roomId: string): boolean {
  if (!state || state.phase === 'draft' || !role || !hasRoom(state, roomId)) return false;
  if (isCrew(role)) return true;
  return state.assign[userId] === roomId;
}

/** Who is in a room now: its guests and the crew visiting it. */
export function peopleIn(state: BreakoutState, roomId: string): string[] {
  const guests = Object.entries(state.assign).filter(([, r]) => r === roomId).map(([u]) => u);
  const crew = Object.entries(state.visiting).filter(([, r]) => r === roomId).map(([u]) => u);
  return [...guests, ...crew];
}

/**
 * The breakout room someone is in now, whatever their role (a guest assigned
 * there or crew visiting), with its name; null in the main room or while the
 * rooms are a draft. Used to attribute a meeting's transcript lines to a room.
 */
export function roomOfPerson(state: BreakoutState | null, userId: string): BreakoutRoom | null {
  if (!state || state.phase === 'draft') return null;
  const roomId = state.visiting[userId] ?? state.assign[userId];
  return state.rooms.find((r) => r.id === roomId) ?? null;
}

/** Everyone away from the main room (guests in a room, crew visiting one); empty in a draft. */
export function awayIds(state: BreakoutState): string[] {
  if (state.phase === 'draft') return [];
  const ids = new Set<string>();
  for (const [u, r] of Object.entries(state.assign)) if (hasRoom(state, r)) ids.add(u);
  for (const [u, r] of Object.entries(state.visiting)) if (hasRoom(state, r)) ids.add(u);
  return [...ids];
}

export interface PresentGuest { userId: string; name: string }

interface ViewBase {
  sessionId: string;
  phase: BreakoutPhase;
  rooms: Array<BreakoutRoom & { count: number }>;
  allowChoose: boolean;
  cap: number;
  durationMs: number | null;
  endsAt: number | null;
  closingEndsAt: number | null;
  broadcast: Broadcast | null;
  myRoomId: string | null;
  /** LiveKit room to be in; null = the session's main room. */
  myLivekitRoom: string | null;
  /** Everyone in my room (user ids), me included. */
  myRoomPeople: string[];
  /**
   * Everyone away in some breakout room (ids only, never which room), so the
   * main room's gallery leaves them out; a meeting shows only who is here.
   */
  away: string[];
}

export interface CrewView extends ViewBase { crew: true; assign: Record<string, string>; visiting: Record<string, string>; guests: PresentGuest[]; mainLive: boolean }
export interface GuestView extends ViewBase { crew: false }

/** What one person receives. Guests never see who else is where, only room sizes and their own room. */
export function viewFor(state: BreakoutState, userId: string, role: Role, ctx: { guests: PresentGuest[]; mainLive: boolean }): CrewView | GuestView {
  const myRoomId = roomOf(state, userId, role);
  const base: ViewBase = {
    sessionId: state.sessionId, phase: state.phase, allowChoose: state.allowChoose, durationMs: state.durationMs, cap: choiceCap(state, ctx.guests.length),
    rooms: state.rooms.map((r) => ({ ...r, count: countIn(state, r.id) })),
    endsAt: state.endsAt, closingEndsAt: state.closingEndsAt, broadcast: state.broadcast, myRoomId,
    myLivekitRoom: myRoomId ? breakoutRoomName(state.sessionId, myRoomId) : null,
    myRoomPeople: myRoomId ? peopleIn(state, myRoomId) : [],
    away: awayIds(state),
  };
  if (!isCrew(role)) return { ...base, crew: false };
  return { ...base, crew: true, assign: state.assign, visiting: state.visiting, guests: ctx.guests, mainLive: ctx.mainLive };
}
