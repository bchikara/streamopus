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
 *   admits them. Denied people leave the list for a separate set
 *   (Session.lobbyDenied), see "The host did not let you in" and may not
 *   knock again in this meeting; so denials never fill the list's cap.
 * - A producer seat asked for while knocking is re-checked when admitted
 *   (admitRole), never taken on trust from the knock.
 * - Turning the waiting room off admits everyone still waiting (Zoom does the
 *   same), so nobody is left knocking at a door that no longer exists.
 *
 * Pure so it is checkable without a database (__checks__/meeting-room.check.ts).
 */

export interface MeetingRoomSettings { locked: boolean; waitingRoom: boolean }

export const MEETING_ROOM_DEFAULTS: MeetingRoomSettings = { locked: false, waitingRoom: false };

/** The most people one meeting keeps waiting at once (denied people are not counted); later knocks are told the lobby is full. */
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

/**
 * One knock. `role` is what they asked to be seated as; a producer seat keeps
 * how it was earned (`via`: the producer link, with a hash of that link's
 * token, or an invite to their verified address) so admitting can re-check it.
 */
export interface WaitingEntry { userId: string; name: string; at: number; role: 'producer' | 'guest'; via?: 'link' | 'invite'; linkHash?: string }

function readEntry(x: Record<string, unknown>): WaitingEntry | null {
  const userId = x && x.userId != null ? String(x.userId) : '';
  const at = x?.at instanceof Date ? x.at.getTime() : typeof x?.at === 'number' ? x.at : NaN;
  if (!ID.test(userId) || !Number.isFinite(at) || x.denied === true) return null;
  const producer = x.role === 'producer' && (x.via === 'link' || x.via === 'invite');
  return {
    userId, at,
    name: typeof x.name === 'string' && x.name.trim() ? x.name.trim().slice(0, 60) : 'Guest',
    role: producer ? 'producer' : 'guest',
    ...(producer ? { via: x.via as 'link' | 'invite' } : {}),
    ...(producer && typeof x.linkHash === 'string' ? { linkHash: x.linkHash } : {}),
  };
}

/** The stored list: valid entries only, one per person (the earliest), first knock first; anyone denied left out. */
export function readWaiting(raw: unknown, denied: ReadonlySet<string> = new Set()): WaitingEntry[] {
  if (!Array.isArray(raw)) return [];
  const best = new Map<string, WaitingEntry>();
  for (const x of raw as Array<Record<string, unknown>>) {
    const entry = readEntry(x);
    if (!entry || denied.has(entry.userId)) continue;
    const had = best.get(entry.userId);
    if (!had || entry.at < had.at) best.set(entry.userId, entry);
  }
  return [...best.values()].sort((a, b) => a.at - b.at || a.userId.localeCompare(b.userId));
}

export type KnockStatus = 'admitted' | 'waiting' | 'denied' | 'locked' | 'none';

/**
 * What the person in the waiting room is told when their page asks. Someone
 * who never knocked learns nothing about the meeting ('none', also for a
 * locked one: the lock is said only in answer to an actual entry).
 */
export function knockStatus(i: { seated: boolean; removed: boolean; denied: boolean; entry: WaitingEntry | undefined }): KnockStatus {
  if (i.seated) return 'admitted';
  if (i.denied) return 'denied';
  if (!i.entry) return 'none';
  return i.removed ? 'denied' : 'waiting';
}

/** Ids picked from the waiting list for Admit: everyone waiting with `all`, else the named ones still waiting. */
export function pickAdmitted(list: WaitingEntry[], ask: { all?: unknown; userIds?: unknown }): WaitingEntry[] {
  if (ask.all === true) return list;
  const ids = Array.isArray(ask.userIds) ? new Set(ask.userIds.filter((x): x is string => typeof x === 'string' && ID.test(x))) : new Set<string>();
  return list.filter((w) => ids.has(w.userId));
}

/**
 * The role an admitted knocker is seated as. A producer seat is re-checked at
 * admit time: the plan must still have a producer seat free, and the producer
 * link they used must still be the session's (same token hash), or their
 * invite as a producer must still stand. Anything else seats them as a guest.
 */
export function admitRole(entry: WaitingEntry, now: { linkHash: string | null; stillInvited: boolean; seatFree: boolean }): 'producer' | 'guest' {
  if (entry.role !== 'producer' || !now.seatFree) return 'guest';
  if (entry.via === 'link') return Boolean(entry.linkHash) && entry.linkHash === now.linkHash ? 'producer' : 'guest';
  if (entry.via === 'invite') return now.stillInvited ? 'producer' : 'guest';
  return 'guest';
}

/** How the room's size is shown to the client: the page size and the number of voices kept, within sane bounds. */
export function clientLimits(i: { pageSize: number; topSpeakers: number }): { pageSize: number; topSpeakers: number } {
  const clamp = (n: number, lo: number, hi: number, d: number) => (Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d);
  return { pageSize: clamp(i.pageSize, 4, 49, 25), topSpeakers: clamp(i.topSpeakers, 1, 12, 5) };
}
