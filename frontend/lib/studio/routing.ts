import type { ShowState } from '@/lib/stage/show';
/**
 * Who sees and hears whom in the studio, from the shared stage state. Every
 * client runs the same rules, and the LiveKit layer only subscribes to what
 * they allow, so a backstage guest's mic never even reaches the stage's
 * browsers. Rules (docs/BACKSTAGE_RESEARCH.md):
 *
 * - People on stage are seen and heard by everyone in the room, so backstage
 *   guests can watch and hear the show to time their entry.
 * - Backstage guests are heard by nobody, except the person talking with them.
 *   The host and producers see a small preview of each backstage guest.
 * - Producers run the show off camera and never publish one: seen by no one,
 *   and heard only through push-to-talk by the target they picked (the host,
 *   one person, or everyone in the studio). Descript's Control Room. Their mic
 *   is published muted and unmuted while the talk button is held, so the
 *   target stays subscribed and the first word is not lost. The stream
 *   renderer never subscribes to producers (lib/stage/rendererAudio.ts).
 * - In a private talk the initiator is heard only by the person they talk to
 *   (so the stage does not hear the host's side), and hears them back. A talk
 *   with someone on stage is talkback: that person stays on air as normal.
 */

import type { Scene } from '@/lib/stage/scene';
import type { Brand } from '@/lib/stage/brand';

export interface Talk { by: string; with: string }
/** A producer's push-to-talk: who it reaches ('host', 'all', or a user id) and whether they are holding the button. */
export interface Talkback { by: string; to: string; on: boolean }
export interface LiveScene { setupId: string; setupName: string; sceneId: string; scenes: Scene[]; active: Scene; brand?: Brand; /** The on-air scene was edited while on air; viewers see the earlier version until it is sent to air. */ pending?: boolean; /** On air (stream or finished show): edits to the on-air scene wait for Send to air (backend stageState onAirVersion). */ held?: boolean; /** The host picked this setup for the session (preparing to stream), not just the default one. */ chosen?: boolean; /** The setup's saved Show panel banners (backend utils/showBanners.ts). */ banners?: Array<{ title: string; subtitle: string }> }
/** Studio Mode's lined-up scene, shared by the host and producers (backend utils/nextScene.ts). Guests never get it. */
export interface NextScene { setupId: string; sceneId: string; by: string; byName: string; at: number }
/** How one person is framed in the stream: Fill (crop) or Fit (whole video), and the crop's focus in percent. */
export interface SeatLook { fit: 'fill' | 'fit'; fx: number; fy: number; /** Mirrored for everyone (program, stream, tiles). */ flip?: boolean }
export interface StageState {
  sessionId: string; hostId: string; stage: string[]; producers: string[]; talks: Talk[]; scene?: LiveScene | null;
  /** People on stage in the order they sit in the stream; per-person framing. */
  order?: string[]; looks?: Record<string, SeatLook>;
  /** What guests may do, and the guests the host asked to unmute while `unmute` is off. */
  guestCan?: GuestCan; mayUnmute?: string[];
  /** The live show (lib/stage/show.ts) and the server clock when this was sent. */
  show?: ShowState | null; serverNow?: number;
  /** Producers' push-to-talk (backend services/talkback.ts). */
  talkback?: Talkback[];
  /** The crew's lined-up next scene (host and producers only). */
  next?: NextScene | null;
  /** Guests who still have to agree to be recorded (backend utils/recordingConsent.ts); a guest gets only themselves. */
  needConsent?: string[];
  /** Rehearsal, raised hands (first up first), spotlight and presenters (backend services/attendeeState.ts). */
  rehearsal?: { on: boolean; record: boolean; since: number };
  hands?: Array<{ userId: string; at: number }>;
  spotlight?: string | null;
  /** Guests who present: may share a screen, advance slides and draw on them (attendee controls, utils/presenter.ts). */
  presenters?: string[];
  /** The program mix (lib/audio/programMix.ts), host and producers only; read with readMix. */
  mix?: unknown;
  /** What is left out of each person's own tracks (lib/recording/recordSelection.ts); a guest gets only their own entry. */
  recordSkip?: unknown;
  /** Mix-minus: guests hear the program mix without themselves (lib/audio/mixMinus.ts). */
  mixMinus?: boolean;
}

export interface GuestCan { screen: boolean; chat: boolean; unmute: boolean }

export type Place = 'stage' | 'backstage' | 'control';

export function placeOf(state: StageState, userId: string): Place {
  if (state.stage.includes(userId)) return 'stage';
  if (state.producers.includes(userId)) return 'control';
  return 'backstage';
}

const runsShow = (state: StageState, id: string) => id === state.hostId || state.producers.includes(id);
const talkBy = (state: StageState, id: string) => state.talks.find((t) => t.by === id);
const talkingTogether = (state: StageState, a: string, b: string) =>
  state.talks.some((t) => (t.by === a && t.with === b) || (t.by === b && t.with === a));

/** A producer's talkback target; 'host' until they pick another. */
export function talkbackTarget(state: StageState, producer: string): string {
  return state.talkback?.find((t) => t.by === producer)?.to ?? 'host';
}

/** Does `producer`'s push-to-talk reach `listener`? Everyone means everyone in the studio (never the stream). */
export function talkbackReaches(state: StageState, producer: string, listener: string): boolean {
  if (producer === listener) return false;
  const to = talkbackTarget(state, producer);
  if (to === 'all') return true;
  if (to === 'host') return listener === state.hostId;
  return listener === to;
}

/** Producers talking to `me` right now, for the "Producer talking to you" chip. */
export function producersTalkingTo(state: StageState, me: string): string[] {
  return (state.talkback ?? []).filter((t) => t.on && state.producers.includes(t.by) && talkbackReaches(state, t.by, me)).map((t) => t.by);
}

/** May `viewer` hear `speaker`'s mic (and screen audio)? */
export function canHear(state: StageState, viewer: string, speaker: string): boolean {
  if (viewer === speaker) return false;
  // Producers are heard only through push-to-talk, private talks included.
  if (placeOf(state, speaker) === 'control') return talkbackReaches(state, speaker, viewer);
  if (talkingTogether(state, viewer, speaker)) return true;
  // Someone who started a private talk is heard only by the person they talk to.
  if (talkBy(state, speaker)) return false;
  const place = placeOf(state, speaker);
  return place === 'stage';
}

/** May `viewer` see `subject`'s camera (and screen share)? */
export function canSee(state: StageState, viewer: string, subject: string): boolean {
  if (viewer === subject) return false;
  const place = placeOf(state, subject);
  if (place === 'stage') return true;
  if (talkingTogether(state, viewer, subject)) return true;
  if (place === 'backstage') return runsShow(state, viewer);
  return false;
}

/**
 * Is `speaker` heard in the stream (live or the program recording)? The stream
 * is a listener nobody talks with, so a host in a private talk is off air even
 * though they stay on stage; the person they talk with keeps their usual place.
 */
export function heardOnAir(state: Pick<StageState, 'stage' | 'talks'>, speaker: string): boolean {
  return state.stage.includes(speaker) && !state.talks.some((t) => t.by === speaker);
}
