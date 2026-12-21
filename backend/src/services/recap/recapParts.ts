import mongoose from 'mongoose';
import type { ISession } from '../../models/Session';
import { Recording } from '../../models/Project';
import { Clip } from '../../models/Clip';
import { MultipartUpload } from '../../models/MultipartUpload';
import { StreamChatMessage } from '../../models/StreamChatMessage';
import AudienceMessage from '../../models/AudienceMessage';
import { StreamReport } from '../../models/StreamReport';
import { ViewerStats } from '../../models/ViewerStats';
import { clipDetectionQueue } from '../../queues/clipDetectionQueue';
import { readUploadReport } from './uploadReports';
import { logger } from '../../utils/logger';
import { personUpload, takeClips, type PersonUpload, type TakeClips } from '../../utils/recapRules';

/**
 * The reads behind the recap (services/recap/sessionRecap.ts), one per
 * question: who recorded and how far their upload is, what each take's clips
 * are doing, how the stream went. Nothing new is tracked: the last upload
 * report each browser already sends (socket `upload:status`) is kept a few
 * minutes in the studio store, and everything else is read from the
 * session's own rows.
 */

type Id = mongoose.Types.ObjectId;

export interface TakeRow { _id: Id; name: string; duration: number; status: 'processing' | 'ready' | 'error'; tempRecordingId?: string; transcriptStatus?: string; transcriptProgress?: number; takeParts?: Record<string, { status: 'assembling' | 'ready' | 'error' }>; createdAt: Date }

/**
 * Only this show's run: rows made since the session last went live (`startedAt`, kept while the session stays
 * active, services/SessionStateService.ts). A session opened again after an earlier run keeps that run's takes,
 * and an old take the server closed as unfinished would otherwise mark the person failed on every later recap.
 */
export const sinceRun = (session: Pick<ISession, 'startedAt'>): { createdAt?: { $gte: Date } } =>
  (session.startedAt ? { createdAt: { $gte: session.startedAt } } : {});

export async function takesOf(session: ISession): Promise<TakeRow[]> {
  const rehearsal = new Set(session.rehearsalTakeIds ?? []);
  const rows = await Recording.find({ sessionId: session._id, still: { $exists: false }, ...sinceRun(session) }).sort({ createdAt: 1 }).limit(50)
    .select('name duration status tempRecordingId transcriptStatus transcriptProgress takeParts createdAt').lean<TakeRow[]>();
  return rows.filter((r) => !r.tempRecordingId || !rehearsal.has(r.tempRecordingId));
}

/** Each person's upload: live report, uploaded pieces, assembled parts. */
export async function uploadsOf(session: ISession, userIds: string[], takes: TakeRow[], now: number): Promise<Map<string, PersonUpload>> {
  const pieces = await MultipartUpload.aggregate<{ _id: Id; total: number; done: number; failed: number }>([
    { $match: { sessionId: session._id, recordingClientId: { $exists: true }, ...sinceRun(session) } },
    { $group: { _id: '$userId', total: { $sum: 1 }, done: { $sum: { $cond: [{ $eq: ['$status', 'completed'] }, 1, 0] } }, failed: { $sum: { $cond: [{ $in: ['$status', ['failed', 'aborted']] }, 1, 0] } } } },
  ]);
  const byUser = new Map(pieces.map((p) => [String(p._id), p]));
  const out = new Map<string, PersonUpload>();
  for (const id of userIds) {
    const p = byUser.get(id);
    const parts = takes.flatMap((t) => (t.takeParts?.[id] ? [t.takeParts[id].status] : []));
    out.set(id, personUpload({ live: await readUploadReport(String(session._id), id), pieces: { total: p?.total ?? 0, done: p?.done ?? 0, failed: p?.failed ?? 0 }, parts }, now));
  }
  return out;
}

/** Who took part in a take: anyone with uploaded pieces or an assembled part. */
export async function recordedIds(session: ISession, takes: TakeRow[]): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const t of takes) for (const k of Object.keys(t.takeParts ?? {})) if (mongoose.Types.ObjectId.isValid(k)) ids.add(k);
  const uploaders = await MultipartUpload.distinct('userId', { sessionId: session._id, recordingClientId: { $exists: true }, ...sinceRun(session) });
  for (const u of uploaders) ids.add(String(u));
  return ids;
}

/** Recordings with a clip detection job waiting or running (a bounded look at the queue). */
async function clipJobsFor(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  try {
    const jobs = await clipDetectionQueue.getJobs(['active', 'waiting', 'delayed'], 0, 200);
    const want = new Set(ids);
    return new Set(jobs.flatMap((j) => (j && want.has(String(j.data?.recordingId)) ? [String(j.data.recordingId)] : [])));
  } catch (error) {
    logger.warn('Recap: clip queue not readable', { error: (error as Error).message });
    return new Set();
  }
}

export async function clipsOf(takes: TakeRow[]): Promise<Array<TakeClips & { id: string; name: string }>> {
  const ids = takes.map((t) => String(t._id));
  const [counts, jobs] = await Promise.all([
    Clip.aggregate<{ _id: Id; n: number }>([{ $match: { recordingId: { $in: takes.map((t) => t._id) } } }, { $group: { _id: '$recordingId', n: { $sum: 1 } } }]),
    clipJobsFor(ids),
  ]);
  const n = new Map(counts.map((c) => [String(c._id), c.n]));
  return takes.map((t) => ({
    id: String(t._id), name: t.name,
    ...takeClips({ status: t.status, transcriptStatus: t.transcriptStatus, transcriptProgress: t.transcriptProgress, clipJob: jobs.has(String(t._id)), clips: n.get(String(t._id)) ?? 0 }),
  }));
}

export interface StreamRecap { peak: number | null; chat: number; destinations: string[]; liveSec: number }

/** How the live stream went, when there was one. */
export async function streamOf(sessionId: string): Promise<StreamRecap | null> {
  const [reports, stats] = await Promise.all([
    StreamReport.find({ sessionId }).select('durationSec destinations').lean<Array<{ durationSec: number; destinations: Array<{ platform?: string; host?: string }> }>>(),
    ViewerStats.find({ sessionId }).select('dests').lean<Array<{ dests: Array<{ label?: string; summary?: { peak?: number | null } }> }>>(),
  ]);
  if (!reports.length && !stats.length) return null;
  const oid = new mongoose.Types.ObjectId(sessionId);
  const [streamLines, watchLines] = await Promise.all([StreamChatMessage.countDocuments({ sessionId: oid }), AudienceMessage.countDocuments({ sessionId: oid })]);
  const peaks = stats.map((s) => s.dests.reduce((sum, d) => sum + (typeof d.summary?.peak === 'number' ? d.summary.peak : 0), 0));
  const names = new Set<string>();
  for (const r of reports) for (const d of r.destinations ?? []) if (d.platform || d.host) names.add(String(d.platform || d.host));
  for (const s of stats) for (const d of s.dests ?? []) if (d.label) names.add(d.label);
  return {
    peak: stats.length && peaks.some((p) => p > 0) ? Math.max(...peaks) : null,
    chat: Math.max(streamLines, watchLines),
    destinations: [...names].slice(0, 12),
    liveSec: reports.reduce((n, r) => n + (r.durationSec || 0), 0),
  };
}
