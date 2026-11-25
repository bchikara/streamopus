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
}

export interface GuestLiveView {
  live: boolean;
}

/** The guest-safe projection: a single boolean, built fresh so no other field can leak through. */
export function guestLiveView(streams: ReadonlyArray<StreamState>): GuestLiveView {
  return { live: streams.some((s) => s.active === true) };
}
