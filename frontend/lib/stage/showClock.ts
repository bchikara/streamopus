import type { Layer } from './scene';

/**
 * The shared show clock (live-presentation-misc). Countdown, clock and timer
 * widgets all read one time: the server's, as this renderer knows it. The
 * studio's program view is a browser whose clock may be off, so applyShow
 * (lib/stage/show.ts) writes `clockOffset` (server minus local, from the
 * stage state's serverNow) into every timed widget; the stream renderer
 * (/egress) runs on synced servers with offset 0; the video editor passes its
 * own time instead (the take clock: time on screen in the edit). The anchors
 * a timer counts from come with the show (backend utils/showClock.ts):
 * when the show went live and the running take's clock, in server time.
 *
 * Elapsed-time overlay pattern: OBS's stopwatch/timer sources and vMix's
 * timers count up from a start the operator does not have to set by hand,
 * show 0:00 until that start, freeze while paused and stop at the end;
 * StreamYard's countdown overlay shares the same mm:ss face, so all three
 * read alike.
 */

export interface TakeClock { startedAt: number; pausedMs: number; pausedAt: number | null }
export interface ShowClock { liveAt: number | null; take: TakeClock | null }
export type TimerFrom = 'live' | 'take';

export const TIMED_KINDS = ['countdown', 'clock', 'timer'] as const;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/** The anchors from the show, checked (it came over the network). */
export function readShowClock(raw: unknown): ShowClock | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as { liveAt?: unknown; take?: unknown };
  const t = typeof r.take === 'object' && r.take !== null ? (r.take as Record<string, unknown>) : null;
  const startedAt = t ? num(t.startedAt) : null;
  return {
    liveAt: num(r.liveAt),
    take: t && startedAt !== null ? { startedAt, pausedMs: num(t.pausedMs) ?? 0, pausedAt: num(t.pausedAt) } : null,
  };
}

/** Elapsed ms on that clock at server time `now`; null when it is not running. Same rule as the backend's. */
export function elapsedMs(clock: ShowClock | null, from: TimerFrom, now: number): number | null {
  if (!clock) return null;
  if (from === 'live') return clock.liveAt === null ? null : Math.max(0, now - clock.liveAt);
  const t = clock.take;
  if (!t) return null;
  return Math.max(0, (t.pausedAt ?? now) - t.startedAt - t.pausedMs);
}

/** The props a timed widget gets from the show: its clock offset, and for a timer the anchors it counts from. */
export function clockProps(clock: ShowClock | null, offset: number): Layer['props'] {
  return {
    clockOffset: Math.round(offset),
    liveAt: clock?.liveAt ?? 0,
    takeAt: clock?.take?.startedAt ?? 0,
    takePausedMs: clock?.take?.pausedMs ?? 0,
    takePausedAt: clock?.take?.pausedAt ?? 0,
  };
}

/** The anchors back from a widget's props (clockProps). */
export function clockOfProps(p: Layer['props']): ShowClock {
  const takeAt = num(p.takeAt);
  return {
    liveAt: num(p.liveAt),
    take: takeAt === null ? null : { startedAt: takeAt, pausedMs: num(p.takePausedMs) ?? 0, pausedAt: num(p.takePausedAt) },
  };
}

/** Server time for a widget: this renderer's wall clock plus the offset the show gave it. */
export const showNow = (p: Layer['props'], wall: number): number => wall + (typeof p.clockOffset === 'number' && Number.isFinite(p.clockOffset) ? p.clockOffset : 0);

const pad = (n: number) => String(n).padStart(2, '0');

/** Whole seconds as m:ss under an hour, h:mm:ss after: one face for countdowns and timers. `up` floors (a timer), else ceils (a countdown). */
export function clockFace(ms: number, up = false): string {
  const s = Math.max(0, up ? Math.floor(ms / 1000) : Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}
