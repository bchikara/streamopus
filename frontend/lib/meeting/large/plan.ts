/**
 * What one browser receives in a large meeting, as one plan the LiveKit layer
 * applies (lib/streaming/subscriptions.ts). Everything not in the plan is
 * unsubscribed, so the server sends nothing for it.
 *
 * - Cameras: only the people on the visible gallery page, or in speaker view
 *   the featured person and the strip. A tile's layer follows its size:
 *   up to 4 tiles high, up to 9 medium, more low (the publisher's simulcast
 *   layers: full, 360p, 180p; lib/streaming/captureSize.ts CALL_PUBLISH).
 *   In speaker view the featured person is high and the strip low.
 * - Screens: the one being presented, high. Another person's screen is not
 *   received until it is presented.
 * - Audio: the latest speakers (lib/meeting/large/speakers.ts) and the
 *   presented screen's sound.
 *
 * Pure: __checks__/large-meeting.check.mjs.
 */

import type { MeetingView } from './gallery';

export type Layer = 'high' | 'medium' | 'low';

export interface PlanInput {
  view: MeetingView;
  /** Cameras on screen: the gallery page, or the featured person plus the strip. */
  visible: readonly string[];
  /** In speaker view, the big tile (pinned, spotlit, else the current speaker). */
  featured: string | null;
  /** Whose screen is presented now, if anyone's. */
  screen: string | null;
  /** Voices kept (slot holders). */
  audible: readonly string[];
}

export interface Plan {
  camera: Record<string, Layer>;
  screen: string | null;
  audio: string[];
}

export function layerForTiles(n: number): Layer {
  if (n <= 4) return 'high';
  if (n <= 9) return 'medium';
  return 'low';
}

export function planOf(i: PlanInput): Plan {
  const camera: Record<string, Layer> = {};
  if (i.view === 'speaker') {
    for (const id of i.visible) camera[id] = 'low';
    // The big tile is a person only when no screen takes the stage.
    if (i.featured && !i.screen) camera[i.featured] = 'high';
  } else {
    const layer = layerForTiles(i.visible.length);
    for (const id of i.visible) camera[id] = layer;
  }
  const audio = [...new Set([...i.audible, ...(i.screen ? [i.screen] : [])])];
  return { camera, screen: i.screen, audio };
}

export type Source = 'camera' | 'screen' | 'other';

/**
 * The plan as the receive policy LiveKitManager asks per track: false = do not
 * receive; true or a layer = receive (video at that layer). The screen's sound
 * comes with the presented screen; a speaker's mic with the voice slots.
 */
export function decide(plan: Plan, identity: string, kind: 'audio' | 'video', source: Source): boolean | Layer {
  if (source === 'screen') return identity === plan.screen ? (kind === 'video' ? 'high' : true) : false;
  if (kind === 'audio') return plan.audio.includes(identity);
  if (source !== 'camera') return false;
  return plan.camera[identity] ?? false;
}

/** A short fingerprint, so the same plan is not applied again on every render. */
export function planKey(plan: Plan): string {
  const cams = Object.keys(plan.camera).sort().map((id) => `${id}:${plan.camera[id][0]}`).join(',');
  return `${cams}|s:${plan.screen ?? ''}|a:${[...plan.audio].sort().join(',')}`;
}
