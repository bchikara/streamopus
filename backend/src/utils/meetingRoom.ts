/**
 * Large meetings (tracker live-large-meetings, docs/LARGE_MEETINGS.md): the
 * host's room rules and the waiting room, as pure rules.
 *
 * Patterns: Zoom's Security menu (Lock meeting, Enable waiting room) and its
 * waiting room list with Admit / Remove / Admit all; Teams' lobby, where
 * people knock and the organiser admits them from a banner without leaving
 * the meeting.
 *
 * - Locked: nobody new gets in, not even into the waiting room. People
 *   already seated (the host and the crew) are never stopped by it.
 * - Waiting room: someone new knocks instead of being seated. They hold no
 *   seat, so the studio page, the LiveKit token and the studio socket all
 *   refuse them (each checks the crew list), until the host or a producer
 *   admits them. Denied people see "The host did not let you in" and may not
 *   knock again in this meeting.
 * - Turning the waiting room off admits everyone still waiting (Zoom does the
 *   same), so nobody is left knocking at a door that no longer exists.
 *
 * Pure so it is checkable without a database (__checks__/meeting-room.check.ts).
 */

export interface MeetingRoomSettings { locked: boolean; waitingRoom: boolean }

export const MEETING_ROOM_DEFAULTS: MeetingRoomSettings = { locked: false, waitingRoom: false };

/** The most people one meeting keeps waiting at once; later knocks are told the lobby is full. */
export const MAX_WAITING = 500;

const ID = /^[0-9a-f]{24}$/i;

export function meetingRoomOf(stored: unknown): MeetingRoomSettings {
  const s = (stored && typeof stored === 'object' ? stored : {}) as { locked?: unknown; waitingRoom?: unknown };
  return { locked: s.locked === true, waitingRoom: s.waitingRoom === true };
}

/** A change from the host: only the two switches, as booleans. A string is the refusal. */
export function readMeetingRoomPatch(raw: unknown): Partial<MeetingRoomSettings> | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'Send locked and/or waitingRoom';
  const out: Partial<MeetingRoomSettings> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k !== 'locked' && k !== 'waitingRoom') return `Unknown setting: ${k}`;
    if (typeof v !== 'boolean') return `${k} must be true or false`;
    out[k] = v;
  }
  return Object.keys(out).length ? out : 'Send locked and/or waitingRoom';
}

export type EntryVerdict = 'enter' | 'wait' | 'locked';

/**
 * What happens to someone opening the join link. Shows are never gated here
 * (their own rules apply); in a meeting the seated always enter, then the lock
 * wins over the waiting room.
 */
export function entryVerdict(i: { kind: unknown; room: MeetingRoomSettings; seated: boolean }): EntryVerdict {
  if (i.kind !== 'meeting' || i.seated) return 'enter';
  if (i.room.locked) return 'locked';
  return i.room.waitingRoom ? 'wait' : 'enter';
}

export interface WaitingEntry { userId: string; name: string; at: number; role: 'producer' | 'guest'; denied: boolean }

/** The stored list: valid entries only, one per person (the earliest), first knock first. */
export function readWaiting(raw: unknown): WaitingEntry[] {
  if (!Array.isArray(raw)) return [];
  const best = new Map<string, WaitingEntry>();
  for (const x of raw as Array<Record<string, unknown>>) {
    const userId = x && x.userId != null ? String(x.userId) : '';
    const at = x?.at instanceof Date ? x.at.getTime() : typeof x?.at === 'number' ? x.at : NaN;
    if (!ID.test(userId) || !Number.isFinite(at)) continue;
    const entry: WaitingEntry = {
      userId, at,
      name: typeof x.name === 'string' && x.name.trim() ? x.name.trim().slice(0, 60) : 'Guest',
      role: x.role === 'producer' ? 'producer' : 'guest',
      denied: x.denied === true,
    };
    const had = best.get(userId);
    const first = !had || at < had.at ? entry : had;
    best.set(userId, { ...first, denied: entry.denied || Boolean(had?.denied) });
  }
  return [...best.values()].sort((a, b) => a.at - b.at || a.userId.localeCompare(b.userId));
}

/** Who the host sees knocking: everyone not yet denied, first knock first. */
export function knocking(list: WaitingEntry[]): WaitingEntry[] {
  return list.filter((w) => !w.denied);
}

export type KnockStatus = 'admitted' | 'waiting' | 'denied' | 'locked' | 'none';

/**
 * What the person in the waiting room is told when their page asks. Someone
 * who never knocked learns nothing about the meeting ('none', also for a
 * locked one: the lock is said only in answer to an actual entry).
 */
export function knockStatus(i: { seated: boolean; removed: boolean; entry: WaitingEntry | undefined }): KnockStatus {
  if (i.seated) return 'admitted';
  if (!i.entry) return 'none';
  if (i.removed || i.entry.denied) return 'denied';
  return 'waiting';
}

/** Ids picked from the waiting list for Admit: everyone waiting with `all`, else the named ones still waiting. */
export function pickAdmitted(list: WaitingEntry[], ask: { all?: unknown; userIds?: unknown }): WaitingEntry[] {
  const open = knocking(list);
  if (ask.all === true) return open;
  const ids = Array.isArray(ask.userIds) ? new Set(ask.userIds.filter((x): x is string => typeof x === 'string' && ID.test(x))) : new Set<string>();
  return open.filter((w) => ids.has(w.userId));
}

/** How the room's size is shown to the client: the page size and the number of voices kept, within sane bounds. */
export function clientLimits(i: { pageSize: number; topSpeakers: number }): { pageSize: number; topSpeakers: number } {
  const clamp = (n: number, lo: number, hi: number, d: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d);
  return { pageSize: clamp(i.pageSize, 4, 49, 25), topSpeakers: clamp(i.topSpeakers, 1, 12, 5) };
}
