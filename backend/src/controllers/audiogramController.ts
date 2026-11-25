import { Request, Response } from 'express';
import { Clip, type IClip } from '../models/Clip';
import { Recording } from '../models/Project';
import { Transcript } from '../models/Transcript';
import { addClipRenderJob } from '../queues/clipRenderQueue';
import { effectiveClip, textBetween, validateRange } from '../services/clipAdjustService';
import { aspectsFor } from '../services/clipFormatService';
import { audiogramDefaults, audiogramSound } from '../services/audiogramSource';
import { sanitizeAudiogram, type AudiogramStyle } from '../utils/audiogram';
import { DEFAULT_TARGETS, clipMaxSec } from '../utils/platformFormats';
import { present } from './clipAdjustController';
import { logger } from '../utils/logger';
import { canInProject } from '../services/workspaceAccess';

/**
 * Audiograms (utils/audiogram): a clip row with `kind: 'audiogram'`, so it is
 * listed, reviewed, trimmed, captioned, made (queues/clipRenderQueue) and
 * downloaded exactly where clips are. Made from a kept or suggested clip (its
 * range and captions) or from any part of a take. Owner only; every query is
 * scoped by the signed-in user.
 */

const isId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{24}$/.test(v);
export const AUDIOGRAM_DETECTOR = 'audiogram';
/** A new audiogram from a take with no range given: its first half minute. */
const FIRST_PART_SEC = 30;

/** The recording, when it belongs to one of the person's shows. */
async function ownedRecording(recordingId: string, userId: string): Promise<{ _id: unknown; projectId: unknown; duration?: number } | null> {
  const rec = await Recording.findById(recordingId).select('projectId duration').lean<{ _id: unknown; projectId: unknown; duration?: number }>();
  if (!rec) return null;
  return (await canInProject(userId, rec.projectId, 'edit')) ? rec : null;
}

/** How long the take is: its stored length, else the transcript's. */
async function takeSec(recordingId: string, stored?: number): Promise<number> {
  if (stored && stored > 0) return stored;
  const t = await Transcript.findOne({ recordingId }).select('duration').lean<{ duration?: number }>();
  return t?.duration ?? 0;
}

/** GET /api/clips/audiogram/options?recordingId= — the look a new one starts with, the show cover and brand colours to offer. */
export const getAudiogramOptions = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = String(req.user!.userId);
    const { recordingId } = req.query;
    if (!isId(recordingId)) { res.status(400).json({ success: false, message: 'recordingId is required' }); return; }
    const rec = await ownedRecording(recordingId, userId);
    if (!rec) { res.status(404).json({ success: false, message: 'Recording not found' }); return; }
    const length = await takeSec(recordingId, rec.duration);
    const [defaults, sound] = await Promise.all([
      audiogramDefaults(userId, recordingId, { startSec: 0, endSec: Math.min(length || FIRST_PART_SEC, FIRST_PART_SEC) }),
      audiogramSound(recordingId),
    ]);
    res.json({ success: true, ...defaults, hasSound: sound.s3Keys.length > 0, maxSec: clipMaxSec(DEFAULT_TARGETS), takeSec: length });
  } catch (error) {
    logger.error('GET /api/clips/audiogram/options failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not load the audiogram options' });
  }
};

interface Plan { recordingId: string; projectId: unknown; startSec: number; endSec: number; title: string; score: number; captionStyle?: string }

/** Where a new audiogram comes from: a clip's range and captions, or a part of a take. A string is the refusal. */
async function planFrom(body: Record<string, unknown>, userId: string): Promise<Plan | string> {
  if (isId(body.clipId)) {
    const clip = await Clip.findOne({ _id: body.clipId, userId });
    if (!clip) return 'Clip not found';
    const cut = effectiveClip(clip);
    return {
      recordingId: String(clip.recordingId), projectId: clip.projectId, startSec: cut.startSec, endSec: cut.endSec,
      title: `Audiogram: ${clip.title}`.slice(0, 200), score: clip.score, ...(cut.captions !== 'off' ? { captionStyle: cut.captions } : {}),
    };
  }
  if (!isId(body.recordingId)) return 'recordingId or clipId is required';
  const rec = await ownedRecording(body.recordingId, userId);
  if (!rec) return 'Recording not found';
  const length = await takeSec(body.recordingId, rec.duration);
  const start = body.startSec ?? 0;
  const end = body.endSec ?? (length > 0 ? Math.min(length, FIRST_PART_SEC) : FIRST_PART_SEC);
  const range = validateRange(start, end, length, clipMaxSec(DEFAULT_TARGETS));
  if (!range.ok) return range.message;
  return { recordingId: body.recordingId, projectId: rec.projectId, startSec: range.startSec, endSec: range.endSec, title: 'Audiogram', score: 0 };
}

/** Queues the made files; puts the row back when queueing fails so it never sits in 'rendering' with no job. */
async function queueRender(clip: IClip, userId: string, previous: string): Promise<void> {
  try {
    const cut = effectiveClip(clip);
    await addClipRenderJob(String(clip._id), userId, { lengthSec: cut.endSec - cut.startSec, shapes: aspectsFor(clip).length });
  } catch (error) {
    await Clip.updateOne({ _id: clip._id }, { $set: { status: previous } });
    throw error;
  }
}

/** The row for a plan: the same range made before is reused (re-styled) rather than duplicated. */
async function upsertAudiogram(plan: Plan, userId: string, style: AudiogramStyle, render: boolean): Promise<IClip> {
  const existing = await Clip.findOne({ recordingId: plan.recordingId, startSec: plan.startSec, endSec: plan.endSec, detectorVersion: AUDIOGRAM_DETECTOR, userId });
  const words = await Transcript.findOne({ recordingId: plan.recordingId }).select('words').lean<{ words?: Array<{ start: number; text: string }> }>();
  const clip = existing ?? new Clip({
    recordingId: plan.recordingId, projectId: plan.projectId, userId, startSec: plan.startSec, endSec: plan.endSec,
    transcript: textBetween(words?.words ?? [], plan.startSec, plan.endSec) || '(no words)',
    title: plan.title, score: plan.score, kind: 'audiogram', detectorVersion: AUDIOGRAM_DETECTOR, status: 'suggested',
    signals: { paceRatio: 1, hookCount: 0, questionCount: 0, meanConfidence: 1, durationSec: plan.endSec - plan.startSec },
    ...(plan.captionStyle ? { captionStyle: plan.captionStyle } : {}),
  });
  if (existing?.status === 'rendering') return existing;
  if (existing?.status === 'discarded') clip.status = 'suggested';
  clip.audiogram = style;
  const previous = clip.status;
  if (render) { clip.status = 'rendering'; clip.error = undefined; }
  await clip.save();
  if (render) await queueRender(clip, userId, previous);
  return clip;
}

/**
 * POST /api/clips/audiogram — `{ clipId }` or `{ recordingId, startSec?, endSec? }`,
 * with an optional `style` and `render` (make it now). Starts from the show's
 * name, the brand kit's colours and the main speaker of the range.
 */
export const createAudiogram = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = String(req.user!.userId);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const plan = await planFrom(body, userId);
    if (typeof plan === 'string') { res.status(/not found/i.test(plan) ? 404 : 400).json({ success: false, message: plan }); return; }
    const sound = await audiogramSound(plan.recordingId);
    if (!sound.s3Keys.length) { res.status(409).json({ success: false, message: 'This take has no sound yet, so there is nothing to draw.' }); return; }
    const { style: base } = await audiogramDefaults(userId, plan.recordingId, plan);
    const style = sanitizeAudiogram(body.style, base);
    if (typeof style === 'string') { res.status(400).json({ success: false, message: style }); return; }
    const clip = await upsertAudiogram(plan, userId, style, body.render === true);
    res.status(201).json({ success: true, clip: present(clip) });
  } catch (error) {
    logger.error('POST /api/clips/audiogram failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not make the audiogram' });
  }
};

/** PATCH /api/clips/:id/audiogram — `{ style }`: shapes, background, waveform, title, speaker. Refused while it is being made. */
export const updateAudiogram = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) { res.status(404).json({ success: false, message: 'Clip not found' }); return; }
    const clip = await Clip.findOne({ _id: req.params.id, userId: req.user!.userId, kind: 'audiogram' });
    if (!clip) { res.status(404).json({ success: false, message: 'Audiogram not found' }); return; }
    if (clip.status === 'rendering') { res.status(409).json({ success: false, message: 'This audiogram is being made. Change it once that finishes.' }); return; }
    const style = sanitizeAudiogram((req.body as { style?: unknown } | undefined)?.style, clip.audiogram ?? undefined);
    if (typeof style === 'string') { res.status(400).json({ success: false, message: style }); return; }
    clip.audiogram = style;
    await clip.save();
    res.json({ success: true, clip: present(clip) });
  } catch (error) {
    logger.error('PATCH /api/clips/:id/audiogram failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save this change' });
  }
};
