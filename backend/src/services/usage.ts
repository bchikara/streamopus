import mongoose from 'mongoose';
import { WITH_TRASHED } from '../models/trash';
import { env } from '../config/env';
import { planOf, TRIAL, type Plan } from '../config/plans';
import { readOnlyMessage, type GatedAction } from '../utils/billing/entitlement';
import { accessFor } from './billing/entitlements';
import { Project, Recording } from '../models/Project';
import { Track } from '../models/Track';
import { Asset } from '../models/Asset';
import { StreamRun, Usage } from '../models/Usage';
import { logger } from '../utils/logger';
import { track } from './analytics/track';
import { noteActivation } from './onboarding/activation';
import { egressClient } from './livekitServer';
import { runTick } from './monitoring/jobs';

/**
 * Metered use per account and month: AI processing (recorded seconds that
 * went through transcription), live streaming (seconds of egress) and
 * storage (bytes of stored tracks, worked out from the files, plus the asset
 * library's files; takes in the
 * Trash still count until they are deleted forever, as in Google Drive). Usage is
 * always counted; the limits only refuse work when USAGE_ENFORCE is on
 * (production). A recording in progress is never stopped: storage only
 * blocks new uploads, streaming only blocks starting a stream.
 */

export const period = (d = new Date()): string => d.toISOString().slice(0, 7);

const asId = (userId: string) => new mongoose.Types.ObjectId(userId);

/**
 * The plan an account's limits follow (a workspace's seats follow its
 * owner's): a paying account's plan (subscription, staff plan or comp), the
 * trial, or read-only once the trial or a paid plan has ended
 * (utils/billing/entitlement.ts). USAGE_ENFORCE still decides whether limits
 * refuse anything.
 */
export async function planFor(userId: string): Promise<Plan> {
  return planOf((await accessFor(userId)).planId);
}

async function add(userId: string, field: 'aiSeconds' | 'streamSeconds', seconds: number): Promise<void> {
  if (!mongoose.Types.ObjectId.isValid(userId) || !(seconds > 0)) return;
  await Usage.updateOne({ userId: asId(userId), period: period() }, { $inc: { [field]: Math.round(seconds) } }, { upsert: true });
}

export const addAiSeconds = (userId: string, seconds: number) => add(userId, 'aiSeconds', seconds);
export const addStreamSeconds = (userId: string, seconds: number) => add(userId, 'streamSeconds', seconds);

const storageCache = new Map<string, { bytes: number; at: number }>();

/** Bytes of every stored track in the account's shows (cached for 5 minutes). */
export async function trackStorageBytes(userId: string): Promise<number> {
  const hit = storageCache.get(userId);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit.bytes;
  // Shows in the Trash still count toward storage until purged (docs/legal/DATA_RETENTION.md).
  const projects = await Project.find({ userId: asId(userId) }).setOptions(WITH_TRASHED).select('_id').lean<{ _id: mongoose.Types.ObjectId }[]>();
  const recs = await Recording.find({ projectId: { $in: projects.map((p) => p._id) } }).select('_id').lean<{ _id: mongoose.Types.ObjectId }[]>();
  const [row] = await Track.aggregate<{ bytes: number }>([
    { $match: { recordingId: { $in: recs.map((r) => r._id) } } },
    { $group: { _id: null, bytes: { $sum: { $ifNull: ['$size', 0] } } } },
  ]);
  const bytes = row?.bytes ?? 0;
  storageCache.set(userId, { bytes, at: Date.now() });
  return bytes;
}

/**
 * Bytes of the account's asset library (scene pictures, clips, sounds, hidden 3D models), read fresh
 * each time (one indexed sum), so an upload made a moment ago counts at once (security review 2026-12-19).
 */
export async function libraryStorageBytes(userId: string): Promise<number> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return 0;
  const [row] = await Asset.aggregate<{ bytes: number }>([
    { $match: { userId: asId(userId) } },
    { $group: { _id: null, bytes: { $sum: { $ifNull: ['$sizeBytes', 0] } } } },
  ]);
  return row?.bytes ?? 0;
}

/** Everything the account stores against its plan: tracks plus the asset library. The storage line, the limits and usage emails all read this. */
export async function storageBytes(userId: string): Promise<number> {
  const [tracks, library] = await Promise.all([trackStorageBytes(userId), libraryStorageBytes(userId)]);
  return tracks + library;
}

export interface UsageReport {
  plan: Plan;
  period: string;
  ai: { usedSeconds: number; limitSeconds: number };
  stream: { usedSeconds: number; limitSeconds: number };
  storage: { usedBytes: number; limitBytes: number };
  enforced: boolean;
}

const DAY = 86_400_000;

/** This month's use, or on the trial the whole trial's (its caps count over the trial, which can span two months). */
async function usedSeconds(userId: string, trialEndsAt: Date | null): Promise<{ aiSeconds: number; streamSeconds: number }> {
  const from = trialEndsAt ? period(new Date(trialEndsAt.getTime() - TRIAL.days * DAY)) : period();
  const rows = await Usage.find({ userId: asId(userId), period: { $gte: from, $lte: period() } }).lean<Array<{ aiSeconds?: number; streamSeconds?: number }>>();
  const total = { aiSeconds: 0, streamSeconds: 0 };
  for (const r of rows) { total.aiSeconds += r.aiSeconds ?? 0; total.streamSeconds += r.streamSeconds ?? 0; }
  return total;
}

export async function usageReport(userId: string): Promise<UsageReport> {
  const access = await accessFor(userId);
  const plan = planOf(access.planId);
  const [row, bytes] = await Promise.all([
    access.state === 'trial' ? usedSeconds(userId, access.trialEndsAt) : Usage.findOne({ userId: asId(userId), period: period() }).lean<{ aiSeconds?: number; streamSeconds?: number }>(),
    storageBytes(userId),
  ]);
  return {
    plan, period: period(), enforced: env.USAGE_ENFORCE,
    ai: { usedSeconds: row?.aiSeconds ?? 0, limitSeconds: plan.aiHours * 3600 },
    stream: { usedSeconds: row?.streamSeconds ?? 0, limitSeconds: plan.streamHours * 3600 },
    storage: { usedBytes: bytes, limitBytes: plan.storageGb * 1e9 },
  };
}

const mins = (s: number) => (s >= 3600 ? `${(s / 3600).toFixed(1).replace(/\.0$/, '')} h` : `${Math.max(0, Math.round(s / 60))} min`);

/** A message saying why the work is refused, or null when it may go ahead. */
/** On a read-only account the refusal says why (the trial or plan ended) instead of a used-up limit. */
async function readOnlyWords(userId: string, action: GatedAction): Promise<string | null> {
  const a = await accessFor(userId);
  return a.state === 'read-only' ? readOnlyMessage(action, a.reason) : null;
}

export async function refuseAi(userId: string, needSeconds: number): Promise<string | null> {
  if (!env.USAGE_ENFORCE) return null;
  const locked = await readOnlyWords(userId, 'ai');
  if (locked) return locked;
  const r = await usageReport(userId);
  const left = r.ai.limitSeconds - r.ai.usedSeconds;
  if (needSeconds <= left) return null;
  return `This needs about ${mins(needSeconds)} of AI time and your ${r.plan.name} plan has ${mins(left)} left this month.`;
}

export async function refuseStream(userId: string): Promise<string | null> {
  if (!env.USAGE_ENFORCE) return null;
  const locked = await readOnlyWords(userId, 'live');
  if (locked) return locked;
  const r = await usageReport(userId);
  if (r.stream.usedSeconds < r.stream.limitSeconds) return null;
  return r.plan.id === 'trial' ? `You have used the trial's ${r.plan.streamHours} live hours. Choose a plan to go live again.` : `You have used this month's ${r.plan.streamHours} live hours on the ${r.plan.name} plan.`;
}

export async function refuseStorage(userId: string, addBytes: number): Promise<string | null> {
  if (!env.USAGE_ENFORCE) return null;
  const locked = await readOnlyWords(userId, 'upload');
  if (locked) return locked;
  const r = await usageReport(userId);
  if (r.storage.usedBytes + addBytes <= r.storage.limitBytes) return null;
  return `This file would take you past the ${r.plan.storageGb} GB of storage on your ${r.plan.name} plan. Delete old recordings and empty the Trash (it still counts), or move up a plan.`;
}

/** A stream started: bill its time to the session's host once it ends. */
export async function openStreamRun(egressId: string, sessionId: string, hostId: string): Promise<void> {
  await StreamRun.updateOne({ egressId }, { $setOnInsert: { egressId, sessionId, userId: asId(hostId), startedAt: new Date(), lastSeenAt: new Date() } }, { upsert: true });
  noteActivation(hostId, 'firstLiveAt');
  track(hostId, 'went_live', {}, { dedupeKey: egressId });
}

/**
 * Close streams LiveKit reports as ended (stopped, failed, dropped) and add
 * their time. An egress LiveKit no longer knows is closed at the last time it
 * was seen running, so time is never over-counted.
 */
export async function settleStreams(): Promise<string[]> {
  const open = await StreamRun.find({ endedAt: { $exists: false } }).limit(200);
  const ended = new Set<string>();
  if (!open.length) return [];
  const client = await egressClient();
  for (const run of open) {
    try {
      const [info] = await client.listEgress({ egressId: run.egressId }).catch(() => []);
      const now = new Date();
      const done = !info || Number(info.status) >= 3;
      if (!done) { run.lastSeenAt = now; await run.save(); continue; }
      const endNs = info?.endedAt ? Number(info.endedAt) : 0;
      const end = endNs > 0 ? new Date(endNs / 1e6) : (info ? now : run.lastSeenAt ?? run.startedAt);
      // Claimed with a conditional write: two processes settling at once add the time once.
      const claimed = await StreamRun.updateOne({ _id: run._id, endedAt: { $exists: false } }, { $set: { endedAt: end } });
      if (!claimed.modifiedCount) continue;
      await addStreamSeconds(String(run.userId), (end.getTime() - run.startedAt.getTime()) / 1000);
      ended.add(String(run.sessionId));
    } catch (e) {
      logger.warn('Stream usage settle failed', { egressId: run.egressId, error: (e as Error).message });
    }
  }
  return [...ended];
}

/** `onEnded` hears the sessions whose stream ended on its own (failed, dropped), so the room can be told. */
export function startStreamUsage(onEnded?: (sessionIds: string[]) => void): void {
  const tick = () => void runTick('stream-usage', async () => {
    const ids = await settleStreams();
    if (ids.length) onEnded?.(ids);
  });
  setInterval(tick, 2 * 60_000);
  tick();
}
