import { Request, Response } from 'express';
import { Clip } from '../models/Clip';
import { Project, Recording } from '../models/Project';
import { Transcript } from '../models/Transcript';
import { addClipDetectionJob } from '../queues/clipDetectionQueue';
import { addClipRenderJob } from '../queues/clipRenderQueue';
import { effectiveClip, validateCropBias } from '../services/clipAdjustService';
import { aspectsFor, renderFor } from '../services/clipFormatService';
import { isAspect } from '../utils/platformFormats';
import { getPresignedDownloadUrl } from '../services/r2Service';
import { logger } from '../utils/logger';
import { canInProject } from '../services/workspaceAccess';

/**
 * Clips REST surface. Per API_DESIGN.md these are flat list reads, simple
 * status mutations, and an async job trigger — so REST, not GraphQL.
 *
 * Every handler scopes by the authenticated user's id. Clips carry a
 * denormalised `userId`, so ownership is enforced in the query itself rather
 * than by a follow-up join that could be forgotten.
 */

/** GET /api/clips?recordingId=&status=&limit= — best clips first. */
export const listClips = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    const { recordingId, status } = req.query;
    const limit = Math.min(Number(req.query.limit) || 50, 200);

    const filter: Record<string, unknown> = { userId: user.userId };
    if (typeof recordingId === 'string' && recordingId) filter.recordingId = recordingId;
    // One directed run's clips (services/clipDirect), in any status but discarded.
    if (typeof req.query.run === 'string' && /^(?:sel-)?[a-f0-9]{8,24}$/.test(req.query.run)) filter['direction.runId'] = req.query.run;
    if (typeof status === 'string' && status) filter.status = status;
    // Rejected clips are kept for re-scoring but never listed by default.
    else filter.status = { $ne: 'discarded' };
    // Audiograms are listed where they were made (the session's moments), not in the triage of suggestions, unless asked for.
    if (req.query.kind === 'audiogram') filter.kind = 'audiogram';
    else if (req.query.kind !== 'all') filter.kind = { $ne: 'audiogram' };

    // The face samples of Auto-frame faces are the server's working data, not part of a clip shown in a list.
    const clips = await Clip.find(filter).select('-autoFrameCache').sort({ score: -1, createdAt: -1 }).limit(limit).lean();

    res.json({ success: true, clips, count: clips.length });
  } catch (error) {
    logger.error('GET /api/clips failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not load clips' });
  }
};

/**
 * POST /api/clips/detect — (re)run detection for a recording.
 *
 * Async trigger: returns 202 with the job id rather than blocking, matching the
 * other pipeline triggers. Safe to call repeatedly — detection upserts against a
 * unique (recording, window, detectorVersion) index.
 */
export const detectClipsForRecording = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    const { recordingId } = req.body as { recordingId?: unknown };

    if (typeof recordingId !== 'string' || !/^[a-f0-9]{24}$/.test(recordingId)) {
      res.status(400).json({ success: false, message: 'recordingId is required' });
      return;
    }

    const recording = await Recording.findById(recordingId).select('projectId');
    if (!recording) {
      res.status(404).json({ success: false, message: 'Recording not found' });
      return;
    }

    // Ownership is on the project, so verify there rather than trusting the body.
    const project = (await canInProject(user.userId, recording.projectId, 'edit')) ? await Project.findById(recording.projectId) : null;
    if (!project) {
      res.status(404).json({ success: false, message: 'Recording not found or unauthorized' });
      return;
    }

    // Fail informatively instead of queueing a job that can only no-op.
    const transcript = await Transcript.findOne({ recordingId }).select('words');
    if (!transcript || !transcript.words?.length) {
      res.status(409).json({
        success: false,
        message: 'This recording has no transcript yet — clips are detected from word timings.',
      });
      return;
    }

    const job = await addClipDetectionJob(recordingId, String(user.userId));
    res.status(202).json({ success: true, jobId: job.id, recordingId });
  } catch (error) {
    logger.error('POST /api/clips/detect failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not start clip detection' });
  }
};

/**
 * PATCH /api/clips/:id — human curation. Only the fields a user owns:
 * the title, and keeping vs. discarding.
 *
 * Discarding is a status change, not a delete: the row is what makes
 * re-detection idempotent, and keeping it stops a rejected clip reappearing on
 * every re-run.
 */
export const updateClip = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    const { title, status } = req.body as { title?: string; status?: string };

    const update: Record<string, unknown> = {};
    if (typeof title === 'string' && title.trim()) update.title = title.trim();
    if (status === 'suggested' || status === 'discarded') update.status = status;

    if (Object.keys(update).length === 0) {
      res.status(400).json({ success: false, message: 'Nothing to update' });
      return;
    }

    const clip = await Clip.findOneAndUpdate(
      { _id: req.params.id, userId: user.userId },
      { $set: update },
      { new: true },
    );

    if (!clip) {
      res.status(404).json({ success: false, message: 'Clip not found' });
      return;
    }

    res.json({ success: true, clip });
  } catch (error) {
    logger.error('PATCH /api/clips/:id failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not update clip' });
  }
};

/**
 * POST /api/clips/:id/render — cut the clip in every shape its platforms need.
 *
 * This is the "keep" action. Detection proposes; rendering costs real compute,
 * so it runs only once a human has chosen the clip. Async trigger returning 202,
 * matching the other pipeline triggers.
 */
export const renderClipById = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    const { cropBias } = req.body as { cropBias?: unknown };

    // Reject out-of-range rather than letting the renderer clamp it: silently
    // "correcting" a value the caller chose hides their bug behind our default.
    const bias = cropBias === undefined ? null : validateCropBias(cropBias);
    if (bias && !bias.ok) {
      res.status(400).json({ success: false, message: bias.message });
      return;
    }

    const clip = await Clip.findOne({ _id: req.params.id, userId: user.userId });
    if (!clip) {
      res.status(404).json({ success: false, message: 'Clip not found' });
      return;
    }
    if (clip.status === 'rendering') {
      // Not an error — the user pressed twice. Report the in-flight render
      // rather than queueing a duplicate cut of the same clip.
      res.status(202).json({ success: true, clipId: String(clip._id), alreadyRendering: true });
      return;
    }

    // Flip to 'rendering' BEFORE queueing: the worker can start immediately, and
    // a job that observed 'suggested' would race this write and lose it.
    const previousStatus = clip.status;
    clip.status = 'rendering';
    clip.error = undefined;
    // The crop position lives on the clip; the worker reads it from there
    // together with the adjusted start and end.
    if (bias?.ok) clip.cropBias = bias.cropBias;
    await clip.save();

    let job: Awaited<ReturnType<typeof addClipRenderJob>>;
    try {
      // Long clips in several shapes get a longer job time limit (a 10-minute clip takes minutes per shape).
      const cut = effectiveClip(clip);
      job = await addClipRenderJob(String(clip._id), String(user.userId), { lengthSec: cut.endSec - cut.startSec, shapes: aspectsFor(clip).length });
    } catch (queueError) {
      // If queueing fails (Redis down, connection reset) the row is already
      // 'rendering' with no job to ever move it, and the duplicate-press guard
      // above would then reject every retry — stuck forever, not just until
      // reload. Put the status back so the clip stays actionable.
      await Clip.updateOne({ _id: clip._id }, { $set: { status: previousStatus } });
      throw queueError;
    }

    res.status(202).json({ success: true, jobId: job.id, clipId: String(clip._id) });
  } catch (error) {
    logger.error('POST /api/clips/:id/render failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not start clip render' });
  }
};

/**
 * GET /api/clips/:id/download?aspect= — a short-lived signed URL for a made
 * file: the shape asked for, else the main file (9:16 when made).
 *
 * The stored `url` is a bare bucket path and is not publicly readable, so the
 * UI cannot link to it directly. Presigning here keeps the bucket private.
 */
export const getClipDownloadUrl = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    const asked = req.query.aspect;
    if (asked !== undefined && !isAspect(asked)) {
      res.status(400).json({ success: false, message: 'Choose 9:16, 1:1, 4:5 or 16:9.' });
      return;
    }
    const clip = await Clip.findOne({ _id: req.params.id, userId: user.userId })
      .select('status s3Key url size title renders rendered aspectRatio rendererVersion startSec endSec adjustedStartSec adjustedEndSec cropBias follow autoFrame captionStyle kind audiogram');

    if (!clip) {
      res.status(404).json({ success: false, message: 'Clip not found' });
      return;
    }
    const file = clip.status === 'ready' ? renderFor(clip, asked) : null;
    if (!file) {
      res.status(409).json({
        success: false,
        message: asked ? `This clip has not been made in ${asked} yet.` : 'This clip has not been rendered yet.',
        status: clip.status,
      });
      return;
    }

    // Named after the clip and its shape so it saves as a file rather than opening in a tab.
    const base = clip.title.replace(/[^\w -]/g, '').trim().slice(0, 60) || (clip.kind === 'audiogram' ? 'audiogram' : 'clip');
    const name = asked ? `${base} ${asked.replace(':', 'x')}.mp4` : `${base}.mp4`;
    const url = await getPresignedDownloadUrl(file.s3Key, 3600, name);
    res.json({ success: true, url, expiresIn: 3600, title: clip.title, aspect: file.aspect });
  } catch (error) {
    logger.error('GET /api/clips/:id/download failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not create download link' });
  }
};
