import type mongoose from 'mongoose';
import { ClipOutcome, type IClipOutcome, type MetricValues } from '../../../models/PostMetrics';
import { Clip } from '../../../models/Clip';
import type { ISocialPost } from '../../../models/SocialPost';
import { daysBetween, utcDay } from './snapshotMath';

/**
 * The Clipper's feedback row (models/PostMetrics.ts ClipOutcome): a clip's
 * moment score at posting next to what the post did. Written with every
 * reading of a clip's post; the week and month numbers are frozen at the
 * first reading on or after day 7 and day 30, so clips of different ages
 * are compared at the same age. The scoring code reads these rows
 * (`outcomesForScoring`).
 */

type Id = mongoose.Types.ObjectId;

export async function recordOutcome(p: ISocialPost, values: MetricValues, now: number, expiresAt: Date): Promise<void> {
  const published = p.publishedAt ?? p.createdAt;
  const age = daysBetween(utcDay(published.getTime()), utcDay(now));
  const had = await ClipOutcome.findById(p._id).select('at7d at30d').lean<Pick<IClipOutcome, 'at7d' | 'at30d'>>();
  const set: Record<string, unknown> = {
    workspaceId: p.workspaceId, userId: p.userId, clipId: p.source.id, recordingId: p.recordingId, platform: p.platform,
    predictedScore: p.clipScore, publishedAt: published, latest: values, latestAt: new Date(now), expiresAt,
  };
  if (age >= 7 && !had?.at7d) { set.at7d = values; set.at7dDay = utcDay(now); }
  if (age >= 30 && !had?.at30d) { set.at30d = values; set.at30dDay = utcDay(now); }
  if (!had) {
    const clip = await Clip.findById(p.source.id).select('signals').lean<{ signals?: Record<string, unknown> }>();
    if (clip?.signals) set.signals = clip.signals;
  }
  await ClipOutcome.updateOne({ _id: p._id }, { $set: set }, { upsert: true });
}

export interface OutcomeRow {
  postId: string;
  clipId: string;
  platform: string;
  predictedScore: number;
  /** Views a week in; absent while the post is younger than that. */
  views7d?: number;
  viewsLatest?: number;
  publishedAt: string;
}

/** Outcomes of one workspace, for the insight and for the scoring branch to tune against. */
export async function outcomesForScoring(workspaceId: Id): Promise<OutcomeRow[]> {
  const rows = await ClipOutcome.find({ workspaceId }).sort({ publishedAt: -1 }).limit(2000).lean<IClipOutcome[]>();
  return rows.map((r) => ({
    postId: String(r._id), clipId: String(r.clipId), platform: r.platform, predictedScore: r.predictedScore,
    // LinkedIn gives no views: its impressions stand in, compared only with other LinkedIn posts.
    views7d: r.at7d?.views ?? r.at7d?.impressions, viewsLatest: r.latest?.views ?? r.latest?.impressions, publishedAt: r.publishedAt.toISOString(),
  }));
}
