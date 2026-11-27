/**
 * One live-status reader per session, shared by every caller of
 * hooks/useLiveStatus.ts. Before, each caller ran its own poll and its own
 * socket listener, so a guest (top bar + viewer feed) asked the server twice
 * every 8 s. Here the first subscriber starts the poll and binds the socket
 * push, the last one stops them. No imports: the platform pieces (fetch,
 * timers, parsing, the chime) come in as deps so the check runs in plain node.
 */

import type { LiveBody } from './liveState';

export interface LiveState {
  live: boolean;
  destinations: number;
  failing: number;
  dropped: boolean;
  /** Platform names (YouTube, Twitch); crew only. */
  platforms: string[];
  /** When the earliest live stream started (ms), when the server says. */
  startedAt: number | null;
}

export interface LiveSocket {
  on(event: string, fn: (d: unknown) => void): unknown;
  off(event: string, fn: (d: unknown) => void): unknown;
}

export interface LiveStoreDeps {
  /** The server's answer for a session, or null when it could not be read. */
  fetchLive(sessionId: string): Promise<unknown | null>;
  parse(raw: unknown): LiveBody;
  chime(): void;
  now(): number;
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(id: unknown): void;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

export const POLL_MS = 8000;
export const FAST_MS = 1500;
export const FAST_FOR_MS = 45_000;
const DELIBERATE_STOP_MS = 30_000;

export const IDLE_LIVE: LiveState = Object.freeze({ live: false, destinations: 0, failing: 0, dropped: false, platforms: [], startedAt: null }) as LiveState;

interface Entry {
  state: LiveState;
  listeners: Set<() => void>;
  sockets: Map<LiveSocket, { refs: number; handler: (d: unknown) => void }>;
  wasLive: boolean;
  timer: unknown;
  fast: boolean;
  slow: unknown;
}

export function sameLiveState(a: LiveState, b: LiveState): boolean {
  return a.live === b.live && a.destinations === b.destinations && a.failing === b.failing && a.dropped === b.dropped
    && a.startedAt === b.startedAt && a.platforms.join('\n') === b.platforms.join('\n');
}

/** The next state from one reading; `dropped` raises when a stream ends without anyone pressing Stop. */
export function nextLiveState(prev: LiveState, body: LiveBody, wasLive: boolean, deliberate: boolean): LiveState {
  const active = body.streams.filter((x) => x.active);
  // Guests get only { live } (backend services/liveView.ts): no "stream stopped" alarm, which is the crew's to act on.
  const dropped = !body.guestView && wasLive && !body.live && !deliberate;
  return {
    live: body.live,
    destinations: active.reduce((n, x) => n + x.destinations, 0),
    failing: active.reduce((n, x) => n + x.failing, 0),
    dropped: dropped || (prev.dropped && !body.live),
    platforms: [...new Set(active.flatMap((x) => x.platforms ?? []))],
    startedAt: active.reduce<number | null>((min, x) => (x.startedAt && (min === null || x.startedAt < min) ? x.startedAt : min), null),
  };
}

export class LiveStatusStore {
  private entries = new Map<string, Entry>();
  private stoppedAt = 0;
  private changedAt = 0;
  private deps: LiveStoreDeps;

  constructor(deps: LiveStoreDeps) {
    this.deps = deps;
  }

  /** Start (or join) the session's poll. Returns the unsubscribe. */
  subscribe(sessionId: string, listener: () => void): () => void {
    const e = this.entryFor(sessionId);
    e.listeners.add(listener);
    if (e.listeners.size === 1) { void this.poll(sessionId); this.schedule(sessionId, e); }
    return () => {
      e.listeners.delete(listener);
      if (!e.listeners.size) this.stopTimers(e);
      this.release(sessionId, e);
    };
  }

  /** One `live-state` listener per socket and session, however many callers bind it. */
  bindSocket(sessionId: string, socket: LiveSocket): () => void {
    const e = this.entryFor(sessionId);
    let s = e.sockets.get(socket);
    if (!s) {
      const handler = (d: unknown) => { if ((d as { sessionId?: unknown } | null)?.sessionId === sessionId) this.apply(sessionId, d); };
      s = { refs: 0, handler };
      e.sockets.set(socket, s);
      socket.on('live-state', handler);
    }
    s.refs++;
    const held = s;
    return () => {
      held.refs--;
      if (held.refs > 0) return;
      socket.off('live-state', held.handler);
      e.sockets.delete(socket);
      this.release(sessionId, e);
    };
  }

  /** The host started or stopped a stream, or the studio rejoined: read now and fast for a while. */
  noteChange(kind: 'start' | 'stop'): void {
    const now = this.deps.now();
    if (kind === 'stop') this.stoppedAt = now;
    this.changedAt = now;
    this.entries.forEach((e, id) => { if (e.listeners.size) { void this.poll(id); this.schedule(id, e); } });
  }

  dismiss(sessionId: string): void {
    const e = this.entries.get(sessionId);
    if (!e || !e.state.dropped) return;
    e.state = { ...e.state, dropped: false };
    this.emit(e);
  }

  get(sessionId: string): LiveState {
    return this.entries.get(sessionId)?.state ?? IDLE_LIVE;
  }

  /** For checks: how many session polls are running. */
  running(): number {
    return [...this.entries.values()].filter((e) => e.timer !== undefined).length;
  }

  private emit(e: Entry): void {
    e.listeners.forEach((l) => l());
  }

  private apply(sessionId: string, raw: unknown): void {
    const e = this.entries.get(sessionId);
    if (!e) return;
    const body = this.deps.parse(raw);
    const deliberate = this.deps.now() - this.stoppedAt < DELIBERATE_STOP_MS;
    if (!body.guestView && e.wasLive && !body.live && !deliberate) this.deps.chime();
    const next = nextLiveState(e.state, body, e.wasLive, deliberate);
    e.wasLive = body.live;
    // The 8 s poll mostly says nothing new: keep the same object so the studio does not re-render for it.
    if (sameLiveState(e.state, next)) return;
    e.state = next;
    this.emit(e);
  }

  private async poll(sessionId: string): Promise<void> {
    const raw = await this.deps.fetchLive(sessionId).catch(() => null);
    if (raw !== null && this.entries.has(sessionId)) this.apply(sessionId, raw);
  }

  private schedule(sessionId: string, e: Entry): void {
    this.stopTimers(e);
    // Right after a start or stop, look often so the chip changes when the stream does.
    const since = this.deps.now() - this.changedAt;
    e.fast = this.changedAt > 0 && since < FAST_FOR_MS;
    e.timer = this.deps.setInterval(() => void this.poll(sessionId), e.fast ? FAST_MS : POLL_MS);
    e.slow = e.fast ? this.deps.setTimeout(() => this.schedule(sessionId, e), FAST_FOR_MS - since) : undefined;
  }

  private stopTimers(e: Entry): void {
    if (e.timer !== undefined) this.deps.clearInterval(e.timer);
    if (e.slow !== undefined) this.deps.clearTimeout(e.slow);
    e.timer = undefined;
    e.slow = undefined;
  }

  private entryFor(sessionId: string): Entry {
    let e = this.entries.get(sessionId);
    if (!e) {
      e = { state: IDLE_LIVE, listeners: new Set(), sockets: new Map(), wasLive: false, timer: undefined, fast: false, slow: undefined };
      this.entries.set(sessionId, e);
    }
    return e;
  }

  private release(sessionId: string, e: Entry): void {
    if (e.listeners.size > 0 || e.sockets.size > 0) return;
    this.stopTimers(e);
    this.entries.delete(sessionId);
  }
}
