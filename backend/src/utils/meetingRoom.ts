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
 * Studios (studio-ask-to-join, owner 2026-12-20) use the same list:
 *
 * - Waiting room on a studio: people arriving by the guest link knock; the
 *   producer link, invited producers and the crew never wait. New studio
 *   sessions start with it on (`startingRoom`); older ones keep it off.
 * - Ask to join (Google Meet's "Ask to join"): a signed-in person with no
 *   seat who opens the studio address may knock (`source: 'ask'`). Their
 *   knock lapses after ASK_TTL_MS, a denial holds them off for
 *   ASK_COOLDOWN_MS (not for good, as a link knock's denial does), and the
 *   host can turn asking off per session (`askToJoin`). Unset reads as OFF
 *   (security review 2026-12-20): only sessions made after the feature
 *   start with it on (`startingRoom`, env ASK_TO_JOIN_DEFAULT).
 *   Turning the waiting room off lets in link knocks only: an ask-knock is a
 *   stranger and always needs a person's yes.
 *
 * Pure so it is checkable without a database (__checks__/meeting-room.check.ts).
 */

export interface MeetingRoomSettings { locked: boolean; waitingRoom: boolean; askToJoin: boolean }

export const MEETING_ROOM_DEFAULTS: MeetingRoomSettings = { locked: false, waitingRoom: false, askToJoin: false };

/** An ask-knock lapses after this long; they can ask again. */
export const ASK_TTL_MS = 10 * 60 * 1000;
/** Someone turned away after asking may not ask again for this long. */
export const ASK_COOLDOWN_MS = 30 * 60 * 1000;

/**
 * The room a new session starts with. A meeting has its waiting room only
 * when asked for; a studio has it unless asked not to, by `studioDefault`
 * (env STUDIO_WAITING_ROOM_DEFAULT, on). Ask to join is written on every new
 * session as `askDefault` (env ASK_TO_JOIN_DEFAULT, on), since unset means off.
 */
export function startingRoom(kind: unknown, asked: unknown, studioDefault: boolean, askDefault: boolean): { locked: false; waitingRoom: boolean; askToJoin: boolean } {
  if (kind === 'meeting') return { locked: false, waitingRoom: asked === true, askToJoin: askDefault };
  return { locked: false, waitingRoom: typeof asked === 'boolean' ? asked : studioDefault, askToJoin: askDefault };
}

/** The most people one meeting keeps waiting at once (denied people are not counted); later knocks are told the lobby is full. */
export const MAX_WAITING = 500;

const ID = /^[0-9a-f]{24}$/i;

export function meetingRoomOf(stored: unknown): MeetingRoomSettings {
  const s = (stored && typeof stored === 'object' ? stored : {}) as { locked?: unknown; waitingRoom?: unknown; askToJoin?: unknown };
  return { locked: s.locked === true, waitingRoom: s.waitingRoom === true, askToJoin: s.askToJoin === true };
}

const SWITCHES = new Set(['locked', 'waitingRoom', 'askToJoin']);

/** A change from the host: only the three switches, as booleans. A string is the refusal. */
export function readMeetingRoomPatch(raw: unknown): Partial<MeetingRoomSettings> | string {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'Send locked, waitingRoom and/or askToJoin';
  const out: Partial<MeetingRoomSettings> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!SWITCHES.has(k)) return `Unknown setting: ${k}`;
    if (typeof v !== 'boolean') return `${k} must be true or false`;
    out[k as keyof MeetingRoomSettings] = v;
  }
  return Object.keys(out).length ? out : 'Send locked, waitingRoom and/or askToJoin';
}

export type EntryVerdict = 'enter' | 'wait' | 'locked';

/**
 * What happens to someone opening the join link. The seated always enter. In
 * a meeting the lock wins over the waiting room (a co-host seat knocks too;
 * admitting re-checks it). A studio is never locked; with its waiting room on
 * guests knock, while the producer link and invited producers (`producer`)
 * walk in as before.
 */
export function entryVerdict(i: { kind: unknown; room: MeetingRoomSettings; seated: boolean; producer?: boolean }): EntryVerdict {
  if (i.seated) return 'enter';
  if (i.kind === 'meeting') {
    if (i.room.locked) return 'locked';
    return i.room.waitingRoom ? 'wait' : 'enter';
  }
  return i.room.waitingRoom && !i.producer ? 'wait' : 'enter';
}

/**
 * One knock. `role` is what they asked to be seated as; a producer seat keeps
 * how it was earned (`via`: the producer link, with a hash of that link's
 * token, or an invite to their verified address) so admitting can re-check it.
 */
export interface WaitingEntry { userId: string; name: string; at: number; role: 'producer' | 'guest'; via?: 'link' | 'invite'; linkHash?: string; source?: 'ask' }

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
    ...(x.source === 'ask' ? { source: 'ask' as const } : {}),
  };
}

/** An ask-knock older than ASK_TTL_MS has lapsed. */
export const askLapsed = (entry: WaitingEntry, now: number): boolean => entry.source === 'ask' && now - entry.at >= ASK_TTL_MS;

/**
 * The stored list: valid entries only, one per person (the earliest), first
 * knock first; anyone denied and any lapsed ask-knock left out.
 */
export function readWaiting(raw: unknown, denied: ReadonlySet<string> = new Set(), now = Date.now()): WaitingEntry[] {
  if (!Array.isArray(raw)) return [];
  const best = new Map<string, WaitingEntry>();
  for (const x of raw as Array<Record<string, unknown>>) {
    const entry = readEntry(x);
    if (!entry || denied.has(entry.userId) || askLapsed(entry, now)) continue;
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

/** Whether an ask-denial still holds them off: a denial from the last ASK_COOLDOWN_MS. */
export function askCoolingOff(raw: unknown, userId: string, now = Date.now()): boolean {
  if (!Array.isArray(raw)) return false;
  return raw.some((x: { userId?: unknown; at?: unknown }) => {
    const at = x?.at instanceof Date ? x.at.getTime() : typeof x?.at === 'number' ? x.at : NaN;
    return Boolean(x) && String(x.userId) === userId && Number.isFinite(at) && now - at < ASK_COOLDOWN_MS;
  });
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
