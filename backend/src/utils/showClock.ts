/**
 * The show clock's anchors (live-presentation-misc): when the show went live
 * and where the running take's clock is, in server time. Filled in by the
 * stage state (services/stageState.ts), never stored, and carried in the show
 * to the studio, the stream renderer (/egress, via room metadata) and overlay
 * links, so a timer source reads the same elapsed time everywhere. Twin of
 * frontend lib/stage/showClock.ts, which draws it.
 */

export interface TakeClock {
  /** Server ms the take started (its clock's zero). */
  startedAt: number;
  /** Ms of finished pauses so far. */
  pausedMs: number;
  /** Server ms the take was paused, while it is. */
  pausedAt: number | null;
}

export interface ShowClock {
  /** Server ms the earliest stream still going out started; null when not live. */
  liveAt: number | null;
  take: TakeClock | null;
}

const ms = (d: Date | number | null | undefined): number | null => {
  const v = d instanceof Date ? d.getTime() : typeof d === 'number' ? d : NaN;
  return Number.isFinite(v) && v > 0 ? v : null;
};

interface ClockFacts {
  liveAt?: Date | number | null;
  recordingActive?: boolean;
  recordingStartTime?: Date | null;
  recordingPausedAt?: Date | null;
  recordingPauses?: Array<{ from: Date | number; to: Date | number }>;
}

/** The anchors from the session's take fields and the open stream's start. */
export function showClockOf(f: ClockFacts): ShowClock {
  const started = f.recordingActive ? ms(f.recordingStartTime) : null;
  const pausedMs = (f.recordingPauses ?? []).reduce((sum, p) => {
    const from = ms(p.from), to = ms(p.to);
    return from !== null && to !== null && to > from ? sum + (to - from) : sum;
  }, 0);
  return {
    liveAt: ms(f.liveAt),
    take: started === null ? null : { startedAt: started, pausedMs, pausedAt: ms(f.recordingPausedAt) },
  };
}

/** Elapsed ms on that clock at server time `now`; null when it is not running (not live, no take). */
export function elapsedMs(clock: ShowClock | null | undefined, from: 'live' | 'take', now: number): number | null {
  if (!clock) return null;
  if (from === 'live') return clock.liveAt === null ? null : Math.max(0, now - clock.liveAt);
  const t = clock.take;
  if (!t) return null;
  const until = t.pausedAt ?? now;
  return Math.max(0, until - t.startedAt - t.pausedMs);
}
