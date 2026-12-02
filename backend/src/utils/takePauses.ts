/**
 * Countdown and pause rules for a studio take (tracker items rec-countdown and
 * rec-pause-resume). Riverside, Zoom and Descript Rooms all pause a take
 * without splitting it: the take stays one recording, the paused stretch is
 * simply not in it. Every device closes its segment when the room pauses and
 * opens the next one on resume, measuring segment starts on the take's
 * "active" clock (pauses left out), so the stitched tracks have no dead air
 * and stay aligned with each other.
 *
 * Times are server ms since epoch. Pure, so __checks__/take-pauses.check.ts runs it.
 */

export interface PauseSpan { from: number; to: number }

/** Where a pause sits in the finished take (seconds on the active clock) and how much was left out. */
export interface TakeCut { atSec: number; durationSec: number }

export const DEFAULT_COUNTDOWN_SEC = 3;
const MAX_COUNTDOWN_SEC = 10;
/** A countdown the server still remembers this long after it ran out is stale (its starter never followed up). */
export const COUNTDOWN_STALE_MS = 5000;
/** A session pausing more than this often is not a real take; later pauses are refused. */
export const MAX_PAUSES = 200;

/** The longest a host's recorder may report it ran before its start-recording reached the server. */
const MAX_RECORDED_BEFORE_MS = 30_000;

/**
 * When the take began on the server's clock: when the start-recording message
 * arrived, minus how long the sender's own recorder had already been running
 * (the host starts locally, then tells the room). Measured as a duration on
 * the sender's clock, so its clock being off does not matter. Every other
 * device places its recording on this start (frontend lib/recording/takeOrigin.ts),
 * so their tracks line up with the host's however long the server took to
 * pass the start on. Nothing sane reported: the arrival time.
 */
export function takeStartAt(receivedAt: number, recordedForMs: unknown): number {
  if (typeof recordedForMs !== 'number' || !Number.isFinite(recordedForMs) || recordedForMs <= 0) return receivedAt;
  return receivedAt - Math.min(MAX_RECORDED_BEFORE_MS, Math.round(recordedForMs));
}

/** Seconds for a countdown: 0 means none; anything malformed falls back to the default; at most 10. */
export function countdownSeconds(raw: unknown): number {
  if (raw === 0) return 0;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) return DEFAULT_COUNTDOWN_SEC;
  return Math.min(MAX_COUNTDOWN_SEC, Math.max(1, Math.round(raw)));
}

/** The countdown still on screen, or null when there is none or it is stale. */
export function liveCountdown(c: { endsAt?: Date | number | null; seconds?: number } | null | undefined, now: number): { endsAt: number; seconds: number } | null {
  if (!c?.endsAt) return null;
  const endsAt = typeof c.endsAt === 'number' ? c.endsAt : c.endsAt.getTime();
  if (!Number.isFinite(endsAt) || now - endsAt > COUNTDOWN_STALE_MS) return null;
  return { endsAt, seconds: c.seconds ?? DEFAULT_COUNTDOWN_SEC };
}

/** Closed pauses plus the open one (counted up to `now`), sorted and clipped so none overlap. */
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

/** Milliseconds paused between the take's start and `at`. */
export function pausedBefore(pauses: ReadonlyArray<PauseSpan>, start: number, at: number): number {
  return pauses.reduce((sum, p) => {
    const from = Math.max(p.from, start);
    const to = Math.min(p.to, at);
    return to > from ? sum + (to - from) : sum;
  }, 0);
}

/** Where `at` lands in the finished take: time since the start with the pauses left out. */
export function activeTakeMs(start: number, at: number, pauses: ReadonlyArray<PauseSpan>): number {
  return Math.max(0, at - start - pausedBefore(pauses, start, at));
}

/** The take's pauses as cuts on its finished timeline, for the Recording (models/Project.ts `pauses`). */
export function takeCuts(start: number, pauses: ReadonlyArray<PauseSpan>): TakeCut[] {
  return pauses
    .filter((p) => p.to > start)
    .map((p) => ({
      atSec: Math.round(activeTakeMs(start, Math.max(p.from, start), pauses)) / 1000,
      durationSec: Math.round(p.to - Math.max(p.from, start)) / 1000,
    }));
}

export type PauseVerdict = { ok: true } | { ok: false; reason: 'not-recording' | 'other-take' | 'already' | 'not-paused' | 'too-many' };

/** May the room pause (or resume) this take now? */
export function pauseVerdict(s: { recordingActive: boolean; activeTakeId: string | null; takeId: string; pausedAt: number | null; pauseCount: number }, want: 'pause' | 'resume'): PauseVerdict {
  if (!s.recordingActive || !s.activeTakeId) return { ok: false, reason: 'not-recording' };
  if (s.activeTakeId !== s.takeId) return { ok: false, reason: 'other-take' };
  if (want === 'pause' && s.pausedAt !== null) return { ok: false, reason: 'already' };
  if (want === 'pause' && s.pauseCount >= MAX_PAUSES) return { ok: false, reason: 'too-many' };
  if (want === 'resume' && s.pausedAt === null) return { ok: false, reason: 'not-paused' };
  return { ok: true };
}
