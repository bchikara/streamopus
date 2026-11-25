/**
 * What a guest may learn about the session's stream: only whether the show is
 * live right now. Stream state for the host and producers carries egress ids,
 * destination counts and errors; none of that (and never a URL or stream key)
 * reaches a guest. StreamYard and Riverside show guests a plain "LIVE" badge
 * and nothing about where the show goes.
 */

export interface StreamState {
  egressId: string;
  active: boolean;
  destinations: number;
  failing: number;
  error?: string;
  /** Where it goes, by name only (YouTube, Twitch), for the crew's status line. */
  platforms?: string[];
  /** When the stream started, ms since epoch. */
  startedAt?: number;
}

export interface GuestLiveView {
  live: boolean;
}

/** The guest-safe projection: a single boolean, built fresh so no other field can leak through. */
export function guestLiveView(streams: ReadonlyArray<StreamState>): GuestLiveView {
  return { live: streams.some((s) => s.active === true) };
}

const PLATFORMS: ReadonlyArray<[RegExp, string]> = [
  [/youtube\.com|youtu\.be/i, 'YouTube'],
  [/twitch\.tv|contribute\.live-video\.net/i, 'Twitch'],
  [/facebook\.com|fbcdn\.net/i, 'Facebook'],
  [/linkedin|licdn/i, 'LinkedIn'],
  [/(^|\.)x\.com$|twitter|pscp\.tv|periscope/i, 'X'],
  [/kick\.com|kick-live/i, 'Kick'],
];

/** The platform an RTMP address goes to, by name; never the address or key itself. */
export function platformOf(url: string): string {
  let host = '';
  try { host = new URL(url).hostname; } catch { /* not a URL: falls through to the generic name */ }
  return PLATFORMS.find(([re]) => re.test(host))?.[1] ?? 'Custom';
}
