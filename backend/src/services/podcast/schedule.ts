/**
 * When an episode is out. Publish now, at a time (a delayed job flips it at
 * that moment, queues/podcastQueue.ts), or keep it a draft. The feed never
 * relies on the job alone: a scheduled episode whose time has passed is in
 * the feed even if the job was lost (Redis restart), and an episode is never
 * in the feed before its audio is stored. Pure (checked by
 * __checks__/podcast-schedule.check.ts).
 */

export type PublishChoice = { mode: 'now' } | { mode: 'schedule'; at: Date } | { mode: 'draft' };
export type EpisodeStatus = 'draft' | 'scheduled' | 'published';

export interface ScheduleState { status: EpisodeStatus; publishAt?: Date; mediaReady: boolean }

/** A schedule must be at least this far ahead (otherwise it is "now") and at most a year ahead. */
export const MIN_AHEAD_MS = 60_000;
export const MAX_AHEAD_MS = 366 * 86_400_000;

export type Plan = { status: EpisodeStatus; publishAt?: Date; delayMs?: number } | { error: string };

/** The choice from the body ({publish: 'now'|'draft'|'schedule', publishAt}), or null when it is not one. */
export function choiceOf(publish: unknown, publishAt: unknown): PublishChoice | null {
  if (publish === 'now' || publish === 'draft') return { mode: publish };
  if (publish !== 'schedule' || typeof publishAt !== 'string') return null;
  const at = new Date(publishAt);
  return Number.isNaN(at.getTime()) ? null : { mode: 'schedule', at };
}

/** The status and time the choice gives, and how long the publish job waits. */
export function planPublish(choice: PublishChoice, now: Date): Plan {
  if (choice.mode === 'draft') return { status: 'draft' };
  if (choice.mode === 'now') return { status: 'published', publishAt: now };
  const ahead = choice.at.getTime() - now.getTime();
  if (ahead < MIN_AHEAD_MS) return { error: 'Pick a time at least a minute from now, or publish now.' };
  if (ahead > MAX_AHEAD_MS) return { error: 'Pick a time within the next year.' };
  return { status: 'scheduled', publishAt: choice.at, delayMs: ahead };
}

/** Is the episode in the feed at `now`? */
export function isLive(e: ScheduleState, now: Date): boolean {
  if (!e.mediaReady) return false;
  if (e.status === 'published') return true;
  return e.status === 'scheduled' && !!e.publishAt && e.publishAt.getTime() <= now.getTime();
}

/** The same rule as a database filter, for the feed query. */
export function liveFilter(now: Date): Record<string, unknown> {
  return { 'media.state': 'ready', deletedAt: null, 'takedown.at': null, $or: [{ status: 'published' }, { status: 'scheduled', publishAt: { $lte: now } }] };
}

/**
 * What a publish job that wakes up should do: publish only when the episode is still scheduled for the
 * time the job was made for. A job from before the owner moved the time, made it a draft or published
 * it by hand does nothing.
 */
export function dueAction(e: ScheduleState, jobAtMs: number): 'publish' | 'skip' {
  if (e.status !== 'scheduled' || !e.publishAt) return 'skip';
  return e.publishAt.getTime() === jobAtMs ? 'publish' : 'skip';
}

/** The job's id: one per episode and time, so moving the time makes a new job and the old one skips. */
export const publishJobId = (episodeId: string, at: Date): string => `podcast-publish-${episodeId}-${at.getTime()}`;
