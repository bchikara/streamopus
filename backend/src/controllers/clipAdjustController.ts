import { Request, Response } from 'express';
import { Clip, type IClip } from '../models/Clip';
import { Transcript } from '../models/Transcript';
import { findClipSourceTrack } from '../services/clipSource';
import { formatState, renderUpToDate, targetsOf } from '../services/clipFormatService';
import { followPlanFor, resolveLabels } from '../services/clipFollowPlan';
import { isCaptionChoice } from '../utils/clipCaptions';
import { sanitizeAudiogram } from '../utils/audiogram';
import { audiogramLevels, audiogramSound, LEVELS_PER_SEC } from '../services/audiogramSource';
import type { ISpeakerEntry } from '../models/Transcript';
import { ASPECTS, FOLLOW_ASPECTS, clipMaxSec } from '../utils/platformFormats';
import type { CropKey } from '../utils/clipFollow';
import {
  CLIP_MIN_SEC, CONTEXT_SEC,
  effectiveClip, validateCropBias, validateRange, wordsBetween,
} from '../services/clipAdjustService';
import { logger } from '../utils/logger';
import { sanitizeExtras } from '../utils/clipExtras';
import { extrasReview, ownsSound } from '../services/clipExtrasReview';
import { clipBrandKit } from '../services/clipExtrasPrep';

/**
 * Review and adjust a clip before it is rendered (REST, owner only).
 *
 * The suggestion (`startSec`/`endSec`) is never overwritten: the person's own
 * range is stored beside it, so Reset is exact and re-detection still matches
 * its row. Every handler scopes by `userId` in the query itself.
 */

const isId = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{24}$/.test(v);

/** The clip as the review sheet needs it: suggestion, current values, state of each file. */
export function present(clip: IClip) {
  const now = effectiveClip(clip);
  return {
    id: String(clip._id),
    recordingId: String(clip.recordingId),
    title: clip.title,
    status: clip.status,
    score: clip.score,
    suggested: { startSec: clip.startSec, endSec: clip.endSec },
    startSec: now.startSec,
    endSec: now.endSec,
    cropBias: now.cropBias,
    /** Follow the speaker is wanted (on unless turned off); the review says whether the take can. */
    follow: now.follow,
    /** Auto-frame faces in the narrow shapes (off unless turned on); POST /api/clips/:id/auto-frame gives its path. */
    autoFrame: now.autoFrame,
    /** Animated captions burned into every shape: 'off' or a utils/clipCaptions preset. */
    captions: now.captions,
    /** Hook, end card, auto-zoom and music as stored (utils/clipExtras), a hook without words included. */
    extras: storedExtras(clip),
    adjusted: now.adjusted,
    /** False when a ready file was cut with older values than the ones shown. */
    renderUpToDate: renderUpToDate(clip),
    aspectRatio: clip.aspectRatio ?? null,
    /** Where it will be posted and in which shape (the vertical default when never chosen). */
    targets: targetsOf(clip),
    /** Each shape it needs: made yet, and cut with the current values. */
    formats: formatState(clip),
    /** How far the render in flight is, 0..1; null when none is running or it has not reported yet. */
    renderProgress: clip.status === 'rendering' && typeof clip.renderProgress === 'number' ? clip.renderProgress : null,
    /** 'audiogram' for a waveform clip (controllers/audiogramController), else 'video'. */
    kind: clip.kind ?? 'video',
    audiogram: clip.kind === 'audiogram' && clip.audiogram ? sanitizeAudiogram(clip.audiogram) : null,
  };
}

/** The clip's extras as the person set them; {} when none or unreadable. */
function storedExtras(clip: IClip) {
  const checked = sanitizeExtras(clip.extras);
  return checked.ok ? checked.extras : {};
}

/** Follow the speaker for the review: whether this take can, and the crop keys of each narrow shape (SOURCE seconds). */
async function followReview(clip: IClip, track: Awaited<ReturnType<typeof findClipSourceTrack>>) {
  const plan = await followPlanFor(track);
  const keys: Partial<Record<string, CropKey[]>> = {};
  const w = track?.width ?? 0;
  const h = track?.height ?? 0;
  if (plan.from !== 'none' && w > 0 && h > 0) {
    // Every narrow shape, so a shape chosen while reviewing previews without a reload.
    for (const aspect of FOLLOW_ASPECTS) keys[aspect] = plan.keysFor(aspect, w, h);
  }
  return { from: plan.from, people: plan.people, available: plan.from !== 'none', keys };
}

/** An audiogram's preview: the sound to play and its levels across the reachable part of the take (from `from`). */
async function audiogramReview(recordingId: string, from: number, to: number) {
  const start = Math.max(0, from);
  const [sound, levels] = await Promise.all([audiogramSound(recordingId), audiogramLevels(recordingId, start, to)]);
  return { trackId: sound.trackId, levels, levelsFrom: start, levelsPerSec: LEVELS_PER_SEC };
}

/** Length of the take a clip is cut from; 0 when nothing has measured it. */
async function takeLength(recordingId: string, trackDuration?: number): Promise<number> {
  if (trackDuration && trackDuration > 0) return trackDuration;
  const transcript = await Transcript.findOne({ recordingId }).select('duration').lean<{ duration?: number }>();
  return transcript?.duration ?? 0;
}

/** GET /api/clips/:id — one clip, light enough to poll while it renders. */
export const getClip = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) { res.status(404).json({ success: false, message: 'Clip not found' }); return; }
    const clip = await Clip.findOne({ _id: req.params.id, userId: req.user!.userId });
    if (!clip) { res.status(404).json({ success: false, message: 'Clip not found' }); return; }
    res.json({ success: true, clip: present(clip), error: clip.status === 'error' ? clip.error ?? null : null });
  } catch (error) {
    logger.error('GET /api/clips/:id failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not load this clip' });
  }
};

/**
 * GET /api/clips/:id/review — everything the review sheet needs to play and
 * adjust one clip: the track to play (through /api/stream/track, which serves
 * ranges), the words around the clip, and the limits.
 */
export const getClipReview = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) { res.status(404).json({ success: false, message: 'Clip not found' }); return; }
    const clip = await Clip.findOne({ _id: req.params.id, userId: req.user!.userId });
    if (!clip) { res.status(404).json({ success: false, message: 'Clip not found' }); return; }

    const recordingId = String(clip.recordingId);
    const [track, transcript] = await Promise.all([
      findClipSourceTrack(recordingId),
      Transcript.findOne({ recordingId }).select('words duration speakers').lean<{ words?: Array<{ start: number; end: number; text: string; speaker?: string }>; duration?: number; speakers?: ISpeakerEntry[] }>(),
    ]);
    const now = effectiveClip(clip);
    // Enough either side to extend to the limit of what a person would reach for.
    const from = Math.min(clip.startSec, now.startSec) - CONTEXT_SEC;
    const to = Math.max(clip.endSec, now.endSec) + CONTEXT_SEC;
    // Merged speakers read as one person, as the captions render reads them (services/clipCaptionFile).
    const words = resolveLabels(wordsBetween(transcript?.words ?? [], from, to)
      .map((w) => ({ start: w.start, end: w.end, text: w.text, ...(w.speaker ? { speaker: w.speaker } : {}) })), transcript?.speakers ?? []);

    res.json({
      success: true,
      clip: present(clip),
      source: track
        ? { trackId: String(track._id), width: track.width ?? null, height: track.height ?? null, durationSec: track.duration || transcript?.duration || 0 }
        : null,
      words,
      // 10 min when every chosen platform takes it (YouTube, TikTok, LinkedIn), else 3 min.
      limits: { minSec: CLIP_MIN_SEC, maxSec: clipMaxSec(targetsOf(clip)) },
      follow: await followReview(clip, track),
      // Hook suggestions, the brand kit for the cards, sounds for the music, and what auto-zoom reads.
      extras: clip.kind === 'audiogram' ? null : await extrasReview(clip, from, to),
      // The workspace brand kit's accent: the preview's spoken word takes it, like the burned file (utils/clipCaptions brandedPreset).
      captionAccent: (await clipBrandKit(String(clip.userId))).accent,
      // An audiogram plays the take's sound (the program file, else the first voice) under its drawn preview.
      audio: clip.kind === 'audiogram' ? await audiogramReview(recordingId, from, to) : null,
      // The main shape; `clip.formats` lists every shape it is made in.
      output: (() => { const a = ASPECTS[formatState(clip)[0]?.aspect ?? '9:16']; return { aspect: a.id, aspectW: a.w, aspectH: a.h }; })(),
    });
  } catch (error) {
    logger.error('GET /api/clips/:id/review failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not load this clip' });
  }
};

/**
 * PATCH /api/clips/:id/adjust — save the person's start, end, crop position, Follow the speaker, Auto-frame faces and captions.
 * Body: `{ startSec, endSec }` (both or neither) and/or `{ cropBias }` and/or `{ follow: boolean }` and/or `{ autoFrame: boolean }`
 * and/or `{ captions: 'off' | preset id }` (utils/clipCaptions) and/or `{ extras }` (utils/clipExtras; {} turns them all off).
 * A range outside the take or the length limits is refused, not clamped.
 */
export const adjustClip = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) { res.status(404).json({ success: false, message: 'Clip not found' }); return; }
    const body = req.body as { startSec?: unknown; endSec?: unknown; cropBias?: unknown; follow?: unknown; autoFrame?: unknown; captions?: unknown; extras?: unknown };
    const hasRange = body.startSec !== undefined || body.endSec !== undefined;
    if (!hasRange && body.cropBias === undefined && body.follow === undefined && body.autoFrame === undefined && body.captions === undefined && body.extras === undefined) { res.status(400).json({ success: false, message: 'Nothing to update' }); return; }
    const extras = body.extras === undefined ? null : sanitizeExtras(body.extras);
    if (extras && !extras.ok) { res.status(400).json({ success: false, message: extras.message }); return; }
    if (body.follow !== undefined && typeof body.follow !== 'boolean') { res.status(400).json({ success: false, message: 'follow must be true or false' }); return; }
    if (body.autoFrame !== undefined && typeof body.autoFrame !== 'boolean') { res.status(400).json({ success: false, message: 'autoFrame must be true or false' }); return; }
    if (body.captions !== undefined && !isCaptionChoice(body.captions)) { res.status(400).json({ success: false, message: 'That caption style is not one Cue makes.' }); return; }

    const clip = await Clip.findOne({ _id: req.params.id, userId: req.user!.userId });
    if (!clip) { res.status(404).json({ success: false, message: 'Clip not found' }); return; }
    if (clip.status === 'rendering') {
      res.status(409).json({ success: false, message: 'This clip is being made. Change it once that finishes.' });
      return;
    }

    if (body.cropBias !== undefined) {
      const bias = validateCropBias(body.cropBias);
      if (!bias.ok) { res.status(400).json({ success: false, message: bias.message }); return; }
      clip.cropBias = bias.cropBias;
    }
    if (typeof body.follow === 'boolean') clip.follow = body.follow;
    if (typeof body.autoFrame === 'boolean') clip.autoFrame = body.autoFrame || undefined;
    if (isCaptionChoice(body.captions)) clip.captionStyle = body.captions === 'off' ? undefined : body.captions;
    if (extras?.ok) {
      const music = extras.extras.music;
      if (music && !(await ownsSound(req.user!.userId, music.file))) { res.status(400).json({ success: false, message: 'That sound is not in your library.' }); return; }
      clip.extras = Object.keys(extras.extras).length ? extras.extras : undefined;
      clip.markModified('extras');
    }
    if (hasRange) {
      const track = await findClipSourceTrack(String(clip.recordingId));
      const range = validateRange(body.startSec, body.endSec, await takeLength(String(clip.recordingId), track?.duration), clipMaxSec(targetsOf(clip)));
      if (!range.ok) { res.status(400).json({ success: false, message: range.message }); return; }
      // Back on the suggestion means "not adjusted": store nothing rather than a copy.
      const same = range.startSec === clip.startSec && range.endSec === clip.endSec;
      clip.adjustedStartSec = same ? undefined : range.startSec;
      clip.adjustedEndSec = same ? undefined : range.endSec;
    }
    await clip.save();
    res.json({ success: true, clip: present(clip) });
  } catch (error) {
    logger.error('PATCH /api/clips/:id/adjust failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save this change' });
  }
};

/** DELETE /api/clips/:id/adjust — back to the suggested start and end, crop to the centre, Follow the speaker to its default, Auto-frame faces off. */
export const resetClipAdjust = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!isId(req.params.id)) { res.status(404).json({ success: false, message: 'Clip not found' }); return; }
    const clip = await Clip.findOneAndUpdate(
      { _id: req.params.id, userId: req.user!.userId, status: { $ne: 'rendering' } },
      { $unset: { adjustedStartSec: '', adjustedEndSec: '', cropBias: '', follow: '', autoFrame: '' } },
      { new: true },
    );
    if (!clip) {
      const exists = await Clip.exists({ _id: req.params.id, userId: req.user!.userId });
      res.status(exists ? 409 : 404).json({ success: false, message: exists ? 'This clip is being made. Change it once that finishes.' : 'Clip not found' });
      return;
    }
    res.json({ success: true, clip: present(clip) });
  } catch (error) {
    logger.error('DELETE /api/clips/:id/adjust failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not reset this clip' });
  }
};

/**
 * POST /api/clips/crop — one crop position for every clip of a recording.
 * Body: `{ recordingId, cropBias }`. People sit in the same place for a whole
 * take, so setting the crop once should not mean setting it ten times.
 * Clips being made right now are left alone.
 */
export const setCropForRecording = async (req: Request, res: Response): Promise<void> => {
  try {
    const body = req.body as { recordingId?: unknown; cropBias?: unknown };
    if (!isId(body.recordingId)) { res.status(400).json({ success: false, message: 'recordingId is required' }); return; }
    const bias = validateCropBias(body.cropBias);
    if (!bias.ok) { res.status(400).json({ success: false, message: bias.message }); return; }
    const result = await Clip.updateMany(
      { recordingId: body.recordingId, userId: req.user!.userId, status: { $ne: 'rendering' } },
      { $set: { cropBias: bias.cropBias } },
    );
    res.json({ success: true, cropBias: bias.cropBias, count: result.matchedCount });
  } catch (error) {
    logger.error('POST /api/clips/crop failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the crop' });
  }
};
