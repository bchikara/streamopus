/**
 * The webinar waiting room (tracker web-waiting-room): before the show the
 * watch page turns into a starting-soon scene with a countdown, a music loop
 * the host picked and, for registrants, the audience chat that carries on into
 * the live show. Research: Webex and BigMarker open the waiting room a set time
 * before the start with the host's music and an optional chat; Crowdcast keeps
 * one chat before, during and after; Zoom Webinars has neither, and its forums
 * ask for both. Pure rules; the clock comes from the caller.
 */

/** Music made by Cue in the browser (lib/webinar/musicBeds.ts), so free to play anywhere. */
export const MUSIC_BEDS = ['calm', 'lofi', 'bright'] as const;
export type MusicBed = typeof MUSIC_BEDS[number];
export type MusicKind = 'none' | 'bed' | 'upload';

export interface WaitingMusic { kind: MusicKind; bed: MusicBed; soundId: string | null; volume: number }

export interface WaitingRoomSettings {
  /** Minutes before the booked start the scene, music and chat open. */
  opensMin: number;
  /** Registrants may chat before the show. */
  chat: boolean;
  music: WaitingMusic;
}

export const WAITING_LIMITS = { opensMin: 5, opensMax: 120, volumeMax: 100 } as const;

export const WAITING_DEFAULTS: WaitingRoomSettings = {
  opensMin: 15, chat: true, music: { kind: 'bed', bed: 'calm', soundId: null, volume: 40 },
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN);
const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, Math.round(n)));
const isBed = (v: unknown): v is MusicBed => typeof v === 'string' && (MUSIC_BEDS as readonly string[]).includes(v);
const isKind = (v: unknown): v is MusicKind => v === 'none' || v === 'bed' || v === 'upload';
const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{24}$/i.test(v);

/** Stored settings with defaults filled in (webinars made before this have none). */
export function waitingRoomOf(stored: unknown): WaitingRoomSettings {
  const s = isObj(stored) ? stored : {};
  const m = isObj(s.music) ? s.music : {};
  const opens = num(s.opensMin);
  const volume = num(m.volume);
  const soundId = isId(m.soundId) ? m.soundId : null;
  const kind = isKind(m.kind) ? m.kind : WAITING_DEFAULTS.music.kind;
  return {
    opensMin: Number.isFinite(opens) ? clamp(opens, WAITING_LIMITS.opensMin, WAITING_LIMITS.opensMax) : WAITING_DEFAULTS.opensMin,
    chat: typeof s.chat === 'boolean' ? s.chat : WAITING_DEFAULTS.chat,
    music: {
      // An upload without a sound plays nothing rather than a surprise.
      kind: kind === 'upload' && !soundId ? 'none' : kind,
      bed: isBed(m.bed) ? m.bed : WAITING_DEFAULTS.music.bed,
      soundId,
      volume: Number.isFinite(volume) ? clamp(volume, 0, WAITING_LIMITS.volumeMax) : WAITING_DEFAULTS.music.volume,
    },
  };
}

/**
 * A host's change, merged over what is stored. A message when it is not
 * allowed. The caller checks that an uploaded sound is the host's own.
 */
export function waitingRoomPatch(raw: unknown, prev: unknown): WaitingRoomSettings | string {
  if (!isObj(raw)) return 'The waiting room settings were not understood.';
  const base = waitingRoomOf(prev);
  const m = isObj(raw.music) ? raw.music : {};
  if ('kind' in m && !isKind(m.kind)) return 'Pick music from the list, your own sound, or none.';
  if ('bed' in m && !isBed(m.bed)) return 'Pick music from the list.';
  if (m.kind === 'upload' && !isId(m.soundId ?? base.music.soundId)) return 'Choose one of your sounds for the music.';
  return waitingRoomOf({
    opensMin: 'opensMin' in raw ? raw.opensMin : base.opensMin,
    chat: typeof raw.chat === 'boolean' ? raw.chat : base.chat,
    music: { ...base.music, ...m },
  });
}

/** When the waiting room opens (ms). */
export const waitingOpensAt = (start: number, w: Pick<WaitingRoomSettings, 'opensMin'>): number => start - w.opensMin * 60_000;

/** The starting-soon scene shows: the show has not started, is not over, and the room is open. */
export function waitingOpen(o: { state: string; start: number; now: number; settings: Pick<WaitingRoomSettings, 'opensMin'> }): boolean {
  return o.state === 'upcoming' && o.now >= waitingOpensAt(o.start, o.settings);
}

/**
 * May a registrant chat right now? While the stream runs whenever chat is on;
 * before it, only with pre-show chat on, from the moment the waiting room
 * opens until the booked end (a late start keeps the room talking).
 */
export function audienceChatOpen(o: {
  chatOn: boolean; preShow: boolean; streaming: boolean; cancelled: boolean;
  now: number; start: number; slotEnd: number; settings: Pick<WaitingRoomSettings, 'opensMin'>;
}): boolean {
  if (!o.chatOn || o.cancelled) return false;
  if (o.streaming) return true;
  return o.preShow && o.now >= waitingOpensAt(o.start, o.settings) && o.now < o.slotEnd;
}

/** The refusal a registrant sees when chat is closed. */
export function chatClosedMessage(o: { chatOn: boolean; preShow: boolean; now: number; start: number; settings: Pick<WaitingRoomSettings, 'opensMin'> }): string {
  if (!o.chatOn) return 'Chat is off for this event.';
  if (o.preShow && o.now < waitingOpensAt(o.start, o.settings)) return `Chat opens ${o.settings.opensMin} minutes before the start.`;
  if (!o.preShow && o.now < o.start) return 'Chat opens when the show starts.';
  return 'Chat is closed now.';
}
