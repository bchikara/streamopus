import mongoose from 'mongoose';
import { env } from '../../config/env';
import { Project, Recording } from '../../models/Project';
import { Track } from '../../models/Track';
import { Transcript } from '../../models/Transcript';
import { UserPrefs } from '../../models/UserPrefs';
import { logger } from '../../utils/logger';
import { refuseReadOnly } from '../billing/entitlements';
import { recordingPayer } from '../billing/payers';
import { startTranscription } from '../transcriptStart';
import { autoDecision } from './toolRules';

/**
 * Automatic results (Riverside's Magic Clips on every recording): after an
 * upload (services/autoTranscript.ts) or a finished studio take
 * (queues/takeAssemblyQueue.ts announce), the transcript starts by itself, and
 * clips and chapters follow it in the cascade. A person can turn it off in
 * Settings > AI services (`UserPrefs.autoResultsOff`; unset = on). Plan limits,
 * the AI minutes and a missing provider are decided by startTranscription,
 * the same rule as the button; when refused the button stays and nothing is
 * charged.
 */

const oid = (id: string) => new mongoose.Types.ObjectId(id);

export async function autoResultsOn(userId: string): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(userId)) return true;
  const row = await UserPrefs.findOne({ userId: oid(userId) }).select('autoResultsOff').lean<{ autoResultsOff?: boolean }>();
  return row?.autoResultsOff !== true;
}

export async function setAutoResults(userId: string, on: boolean): Promise<boolean> {
  await UserPrefs.updateOne({ userId: oid(userId) }, on ? { $unset: { autoResultsOff: 1 } } : { $set: { autoResultsOff: true } }, { upsert: true });
  return on;
}

/**
 * Whether automatic AI work (transcript, clips, chapters) may start on a
 * recording: its payer (services/billing/payers.ts, the show's) must not be
 * read-only, the same rule requireActive('ai') applies to the buttons. After
 * the trial an account gets no AI work until it pays (owner, 2026-12-19).
 * Fails closed when enforcing: no payer, no automatic work.
 */
export async function autoAiAllowed(recordingId: string): Promise<boolean> {
  if (!env.USAGE_ENFORCE) return true;
  const payer = await recordingPayer(recordingId);
  if (!payer) return false;
  return !(await refuseReadOnly(payer, 'ai'));
}

export type TakeAutoResult = 'started' | 'skipped' | 'refused' | 'failed';

/**
 * A finished studio take: start its transcript once, when the owner has
 * automatic results on. Claimed with one conditional write on the take's
 * transcript status ('pending' -> 'queued'), so the several "part settled"
 * calls of one take start it at most once; a refusal puts it back to
 * 'pending' so the Transcript tab keeps its button. Never throws.
 */
export async function maybeAutoResultsForTake(recordingId: string): Promise<TakeAutoResult> {
  try {
    const rec = await Recording.findById(recordingId);
    if (!rec || rec.prep) return 'skipped'; // added files go through services/autoTranscript.ts
    const project = await Project.findById(rec.projectId).select('userId').lean<{ userId?: unknown }>();
    if (!project?.userId) return 'skipped';
    const ownerId = String(project.userId);
    const tracks = await Track.find({ recordingId, status: 'ready' }).select('type hasAudio').lean<Array<{ type: string; hasAudio?: boolean }>>();
    const decision = autoDecision({
      serverOn: env.UPLOAD_AUTO_TRANSCRIBE,
      userOn: await autoResultsOn(ownerId),
      hasSound: tracks.some((t) => t.type === 'audio' || t.hasAudio !== false),
      hasTranscript: Boolean(await Transcript.exists({ recordingId })),
      transcriptBusy: rec.transcriptStatus === 'queued' || rec.transcriptStatus === 'processing',
    });
    if (!decision.run) return 'skipped';
    if (!(await autoAiAllowed(recordingId))) { logger.info('Automatic results skipped: the payer is read-only', { recordingId }); return 'skipped'; }
    const claimed = await Recording.updateOne({ _id: rec._id, transcriptStatus: { $in: ['pending', null] } }, { $set: { transcriptStatus: 'queued' } });
    if (claimed.modifiedCount === 0) return 'skipped';
    const started = await startTranscription(rec, ownerId);
    if (started.ok) { logger.info('Automatic results started for a take', { recordingId }); return 'started'; }
    await Recording.updateOne({ _id: rec._id, transcriptStatus: 'queued' }, { $set: { transcriptStatus: 'pending' } });
    logger.info('Automatic results not started', { recordingId, reason: started.message });
    return started.status === 402 ? 'refused' : 'skipped';
  } catch (error) {
    logger.warn('Automatic results failed to start', { recordingId, error: (error as Error).message });
    await Recording.updateOne({ _id: recordingId, transcriptStatus: 'queued', transcriptId: { $exists: false } }, { $set: { transcriptStatus: 'pending' } }).catch(() => undefined);
    return 'failed';
  }
}
