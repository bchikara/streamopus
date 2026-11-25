/**
 * Pause and countdown math for a take (tracker items rec-pause-resume and
 * rec-countdown; backend utils/takePauses.ts holds the same rules on the
 * server's clock). A paused stretch is not part of the take: every device
 * closes its segment on pause and opens the next on resume, and measures
 * segment starts on the take's "active" clock (pauses left out), so the
 * stitched tracks have no dead air and stay aligned with each other.
 *
 * Pure (no browser APIs), so __checks__/take-pauses.check.mjs runs it.
 */

export interface PauseSpan { from: number; to: number }

/** Server ms to this device's clock: the server's own "now" in the same message corrects for skew. */
export function toLocalClock(serverMs: number, serverNow: number, now: number): number {
  return serverMs - (serverNow - now);
}

/** Closed pauses plus the open one (counted up to `now`), sorted and merged so none overlap. */
export function normalizePauses(closed: ReadonlyArray<PauseSpan>, openFrom: number | null, now: number): PauseSpan[] {
  const all = [...closed, ...(openFrom !== null ? [{ from: openFrom, to: Math.max(openFrom, now) }] : [])]
    .filter((p) => Number.isFinite(p.from) && Number.isFinite(p.to) && p.to > p.from)
    .sort((a, b) => a.from - b.from);
  const out: PauseSpan[] = [];
  for (const p of all) {
    const last = out[out.length - 1];
    if (last && p.from < last.to) last.to = Math.max(last.to, p.to);
    else out.push({ ...p });
  }
  return out;
}

/** Milliseconds paused between `start` and `at`. */
export function pausedBefore(pauses: ReadonlyArray<PauseSpan>, start: number, at: number): number {
  return pauses.reduce((sum, p) => {
    const from = Math.max(p.from, start);
    const to = Math.min(p.to, at);
    return to > from ? sum + (to - from) : sum;
  }, 0);
}

/** The take's clock at `at`: time since its start with the pauses left out. Stands still while paused. */
export function activeTakeMs(start: number, at: number, pauses: ReadonlyArray<PauseSpan>): number {
  return Math.max(0, at - start - pausedBefore(pauses, start, at));
}

/**
 * Where a segment starts on the take's timeline. `pausedMs` is everything
 * this recorder has been paused since the take's origin: pauses before it
 * joined (from the room) plus the ones it sat through (measured on this
 * device, which is when its media really stopped and started again).
 */
export function segmentOffsetMs(segmentStartedAt: number, origin: number, pausedMs: number): number {
  return Math.max(0, segmentStartedAt - origin - pausedMs);
}

/** The number on screen during a countdown: 3, 2, 1, then 0 once it has run out. */
export function countdownNumber(endsAt: number, now: number): number {
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}

/** The take's pauses as cuts on its finished timeline (what the Recording stores). */
export function takeCuts(start: number, pauses: ReadonlyArray<PauseSpan>): Array<{ atMs: number; durationMs: number }> {
  return pauses
    .filter((p) => p.to > start)
    .map((p) => ({ atMs: activeTakeMs(start, Math.max(p.from, start), pauses), durationMs: p.to - Math.max(p.from, start) }));
}
