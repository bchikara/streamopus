/**
 * What a guest may learn about the session's stream: only whether the show is
 * live right now. Stream state for the host and producers carries egress ids,
 * destination counts and errors; none of that (and never a URL or stream key)
 * reaches a guest. StreamYard and Riverside show guests a plain "LIVE" badge
 * and nothing about where the show goes.
 */

export type StreamFormat = 'landscape' | 'portrait' | 'square';

/** One destination of a stream: its server name only (the path holds the stream key and never leaves the server). */
export interface StreamTarget {
  host: string;
  failing: boolean;
}

export interface StreamState {
  egressId: string;
  active: boolean;
  /** Accepted by LiveKit but not sending yet. */
  starting?: boolean;
  destinations: number;
  failing: number;
  error?: string;
  /** The canvas: each format is its own egress (Go live panel). */
  format?: StreamFormat;
  targets?: StreamTarget[];
}

export interface GuestLiveView {
  live: boolean;
}

/** The guest-safe projection: a single boolean, built fresh so no other field can leak through. */
export function guestLiveView(streams: ReadonlyArray<StreamState>): GuestLiveView {
  return { live: streams.some((s) => s.active === true) };
}

/** The egress `layout` the Go live panel starts with ('stage' is the 16:9 one). */
export function formatOfLayout(layout: string | undefined): StreamFormat {
  return layout === 'portrait' || layout === 'square' ? layout : 'landscape';
}

/** The server name of a stream address, without its path, query or credentials (they carry the key). */
export function targetHost(url: string): string {
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/?#]*@)?([^/:?#]+)/i.exec(url.trim());
  return m ? m[1].toLowerCase() : '';
}

export interface LivePushes {
  /** To the host and producers (studio:<id>:control). */
  crew: { sessionId: string; streams: StreamState[] };
  /** To everyone else in the room. */
  guests: { sessionId: string } & GuestLiveView;
}

/** The `live-state` socket payloads: full details for the crew, only { live } for guests. */
export function livePushes(sessionId: string, streams: ReadonlyArray<StreamState>): LivePushes {
  return {
    crew: { sessionId, streams: streams.map((s) => ({ ...s, targets: s.targets?.map((t) => ({ host: t.host, failing: t.failing })) })) },
    guests: { sessionId, ...guestLiveView(streams) },
  };
}
