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
 * - Producers run the show off camera: seen by no one, heard by the host and
 *   other producers, and by whoever they are talking to.
 * - In a private talk the initiator is heard only by the person they talk to
 *   (so the stage does not hear the host's side), and hears them back. A talk
 *   with someone on stage is talkback: that person stays on air as normal.
 */

import type { Scene } from '@/lib/stage/scene';
import type { Brand } from '@/lib/stage/brand';

export interface Talk { by: string; with: string }
export interface LiveScene { setupId: string; setupName: string; sceneId: string; scenes: Scene[]; active: Scene; brand?: Brand; /** The on-air scene was edited while on air; viewers see the earlier version until it is sent to air. */ pending?: boolean; /** The host picked this setup for the session (preparing to stream), not just the default one. */ chosen?: boolean }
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

/** May `viewer` hear `speaker`'s mic (and screen audio)? */
export function canHear(state: StageState, viewer: string, speaker: string): boolean {
  if (viewer === speaker) return false;
  if (talkingTogether(state, viewer, speaker)) return true;
  // Someone who started a private talk is heard only by the person they talk to.
  if (talkBy(state, speaker)) return false;
  const place = placeOf(state, speaker);
  if (place === 'stage') return true;
  if (place === 'control') return runsShow(state, viewer);
  return false;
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
