import { useEffect, useState, useSyncExternalStore } from 'react';
import { activeTakeMs, countdownNumber, normalizePauses, pausedBefore, toLocalClock, type PauseSpan } from '@/lib/recording/takePauses';

/**
 * The room's take as everyone sees it: the countdown before it, when it
 * started, and its pauses, all on this device's clock (server times are
 * converted with the server's "now" sent alongside). One copy for the status
 * lines, the timers, the record controls and the recorder, like
 * recordingModeStore. Fed by hooks/useTakeControlSync.ts.
 */

export interface Countdown { endsAt: number; seconds: number; by: string | null }

export interface TakeControlSnapshot {
  takeId: string | null;
  startedAt: number | null;
  paused: boolean;
  pausedAt: number | null;
  /** Closed pauses of the running take. */
  pauses: PauseSpan[];
  countdown: Countdown | null;
}

/** What the server sends with recording events (backend services/takeControl.ts takeControlPayload). */
export interface TakeControlPayload {
  recordingId?: string | null;
  recordingStartTime?: number | null;
  paused?: boolean;
  pausedAt?: number | null;
  pauses?: PauseSpan[];
  countdown?: { endsAt: number; seconds: number } | null;
  serverNow?: number;
}

const EMPTY: TakeControlSnapshot = { takeId: null, startedAt: null, paused: false, pausedAt: null, pauses: [], countdown: null };
let snapshot: TakeControlSnapshot = EMPTY;
const listeners = new Set<() => void>();

function set(next: Partial<TakeControlSnapshot>): void {
  snapshot = { ...snapshot, ...next };
  listeners.forEach((l) => l());
}

export const takeControlStore = {
  get: (): TakeControlSnapshot => snapshot,
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  setCountdown(c: { endsAt: number; seconds: number; serverNow?: number; by?: string | null }, now = Date.now()) {
    const endsAt = Number.isFinite(c.serverNow) ? toLocalClock(c.endsAt, c.serverNow as number, now) : now + c.seconds * 1000;
    set({ countdown: { endsAt, seconds: c.seconds, by: c.by ?? null } });
  },
  clearCountdown() { if (snapshot.countdown) set({ countdown: null }); },
  /** A running take (start, pause, resume or a sync after joining). */
  applyTake(p: TakeControlPayload, now = Date.now()) {
    const local = (ms: number) => (Number.isFinite(p.serverNow) ? toLocalClock(ms, p.serverNow as number, now) : ms);
    set({
      takeId: p.recordingId ?? snapshot.takeId,
      startedAt: Number.isFinite(p.recordingStartTime) ? local(p.recordingStartTime as number) : snapshot.startedAt ?? now,
      paused: Boolean(p.paused),
      pausedAt: p.paused && Number.isFinite(p.pausedAt) ? local(p.pausedAt as number) : null,
      pauses: (p.pauses ?? []).map((s) => ({ from: local(s.from), to: local(s.to) })),
      countdown: null,
    });
  },
  /** The take ended (or there is none): keep a countdown that is running. */
  endTake() { set({ takeId: null, startedAt: null, paused: false, pausedAt: null, pauses: [] }); },
  reset() { snapshot = EMPTY; listeners.forEach((l) => l()); },
};

/** All pauses of the running take, the open one counted up to `now`. */
export function pausesUntil(s: TakeControlSnapshot, now: number): PauseSpan[] {
  return normalizePauses(s.pauses, s.paused ? s.pausedAt ?? now : null, now);
}

/** The take's clock (pauses left out), or null when no take is running. */
export function takeElapsedMs(s: TakeControlSnapshot, now: number): number | null {
  if (s.startedAt === null) return null;
  return activeTakeMs(s.startedAt, now, pausesUntil(s, now));
}

/** For a recorder starting late: time paused since `origin`, and whether the room is paused now. */
export function lateStart(origin: number | undefined, now = Date.now()): { pausedBeforeMs: number; startPaused: boolean } {
  const s = snapshot;
  const start = origin ?? s.startedAt ?? now;
  return { pausedBeforeMs: pausedBefore(pausesUntil(s, now), start, now), startPaused: s.paused };
}

export function useTakeControl(): TakeControlSnapshot {
  return useSyncExternalStore(takeControlStore.subscribe, takeControlStore.get, () => EMPTY);
}

/** Ticks every `everyMs` while `on`, for countdown numbers and timers. */
function useNow(on: boolean, everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => window.clearInterval(t);
  }, [on, everyMs]);
  return now;
}

/** The number to show (3, 2, 1) while a countdown runs; null otherwise (also once it reached 0). */
export function useCountdownNumber(): number | null {
  const { countdown } = useTakeControl();
  const now = useNow(countdown !== null, 100);
  if (!countdown) return null;
  const n = countdownNumber(countdown.endsAt, now);
  return n > 0 ? n : null;
}

/** The running take's clock in ms right now (frozen while paused), or null; no React, for readers that tick on their own. */
export function takeClockNow(now = Date.now()): number | null {
  const s = snapshot;
  return takeElapsedMs(s, s.paused ? s.pausedAt ?? now : now);
}

/**
 * Re-renders only the component that calls it, every `everyMs` while `on`,
 * and returns `read()`. Timers live in leaf components (the clock text), so
 * a running take does not re-render the whole studio twice a second.
 */
export function useTickingValue<T>(read: () => T, on: boolean, everyMs = 500): T {
  useNow(on, everyMs);
  return read();
}

/** The running take's clock in ms (frozen while paused), or null when the room has no take. */
export function useTakeClock(): number | null {
  const s = useTakeControl();
  const now = useNow(s.startedAt !== null && !s.paused, 500);
  return takeElapsedMs(s, s.paused ? s.pausedAt ?? now : now);
}
