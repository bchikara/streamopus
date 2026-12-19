/**
 * How many things go up at once: two files at a time across the tray, four
 * parts at a time inside each file (the same limits Google Drive and Dropbox
 * keep so one large file does not starve the rest). Also the speed and time
 * left shown per file. Pure, so lib/upload/__checks__ runs it.
 */

export const MAX_FILES = 2;
export const MAX_PARTS = 4;

export type JobState = 'queued' | 'uploading' | 'finishing' | 'paused' | 'stopped' | 'done' | 'failed' | 'cancelled';

/** States that hold one of the file slots. */
export const ACTIVE: ReadonlySet<JobState> = new Set<JobState>(['uploading', 'finishing']);
/** States that mean "still going" (leaving the page would lose them). */
export const PENDING: ReadonlySet<JobState> = new Set<JobState>(['queued', 'uploading', 'finishing']);

/** Ids of queued jobs to start now, in the order they were added. */
export function pickToStart(jobs: ReadonlyArray<{ id: string; state: JobState }>, maxActive = MAX_FILES): string[] {
  const free = maxActive - jobs.filter((j) => ACTIVE.has(j.state)).length;
  if (free <= 0) return [];
  return jobs.filter((j) => j.state === 'queued').slice(0, free).map((j) => j.id);
}

/**
 * Runs `work` over `items`, at most `limit` at a time. Stops starting new ones
 * once `stopped()` is true or one fails; resolves when every started one has
 * settled, rethrowing the first failure.
 */
export async function runPool<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>, stopped: () => boolean = () => false): Promise<void> {
  let next = 0;
  let failure: { e: unknown } | null = null;
  const lane = async (): Promise<void> => {
    while (!failure && !stopped() && next < items.length) {
      const item = items[next++];
      try { await work(item); } catch (e) { if (!failure) failure = { e }; }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, lane));
  if (failure) throw (failure as { e: unknown }).e;
}

export interface Sample { at: number; bytes: number }

/** Bytes per second over the last `windowMs` of samples (bytes = total sent so far). */
export function rateOf(samples: readonly Sample[], now: number, windowMs = 8000): number {
  const recent = samples.filter((s) => now - s.at <= windowMs);
  if (recent.length < 2) return 0;
  const first = recent[0];
  const last = recent[recent.length - 1];
  const dt = (last.at - first.at) / 1000;
  return dt > 0 ? Math.max(0, (last.bytes - first.bytes) / dt) : 0;
}

/** Keeps the samples short: drops ones older than the window, adds this one. */
export function addSample(samples: readonly Sample[], s: Sample, windowMs = 8000): Sample[] {
  return [...samples.filter((x) => s.at - x.at <= windowMs), s];
}

/** Seconds left at this rate, or null when not known yet. */
export function secondsLeft(remaining: number, rate: number): number | null {
  if (remaining <= 0) return 0;
  return rate > 0 ? Math.ceil(remaining / rate) : null;
}

/** "45 s left", "3 min left", "1 h 5 min left". */
export function timeLeftText(seconds: number | null): string {
  if (seconds === null) return '';
  if (seconds < 60) return `${Math.max(1, seconds)} s left`;
  const min = Math.round(seconds / 60);
  if (min < 60) return `${min} min left`;
  return `${Math.floor(min / 60)} h ${min % 60} min left`;
}

/** "4.2 MB/s", "650 KB/s". */
export function speedText(rate: number): string {
  if (rate <= 0) return '';
  return rate >= 1e6 ? `${(rate / 1e6).toFixed(1)} MB/s` : `${Math.max(1, Math.round(rate / 1e3))} KB/s`;
}

/** Overall 0-100 over the jobs still in the tray (done ones count as full). */
export function overallPercent(jobs: ReadonlyArray<{ state: JobState; loaded: number; size: number }>): number {
  const counted = jobs.filter((j) => j.state !== 'cancelled' && j.state !== 'failed');
  const total = counted.reduce((s, j) => s + j.size, 0);
  if (total <= 0) return counted.length && counted.every((j) => j.state === 'done') ? 100 : 0;
  const sent = counted.reduce((s, j) => s + (j.state === 'done' ? j.size : Math.min(j.loaded, j.size)), 0);
  return Math.min(100, (sent / total) * 100);
}
