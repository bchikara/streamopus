import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Project, Recording } from '../models/Project';
import { logger } from '../utils/logger';
import { recordActivity } from '../services/activity';
import { isApproved } from '../services/approvals/gates';
import { LOCKED_MESSAGE } from '../utils/approvalRules';
import { actionFor, canInProject } from '../services/workspaceAccess';
import { audioTranslationQueue } from '../queues/audioTranslationQueue';
import { trashTake } from '../services/trash/moves';
import { keepWhatArrived } from '../services/keepArrived';
import { NOT_TRASHED } from '../utils/trashRules';
import { startTranscription } from '../services/transcriptStart';
import { currentLanguageMenu } from '../services/languages';
import { canonicalLanguage, languageName } from '../utils/languages/catalog';
import { offers } from '../utils/languages/menu';

export const generateTranscript = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    const { id: recordingId } = req.params;

    logger.debug('POST /api/recordings/:id/transcript — generateTranscript', { recordingId });

    const recording = await Recording.findById(recordingId);
    if (!recording) {
      res.status(404).json({ success: false, message: 'Recording not found' });
      return;
    }

    const project = (await canInProject(user.userId, recording.projectId, 'edit')) ? await Project.findById(recording.projectId) : null;
    if (!project) {
      res.status(403).json({ success: false, message: 'Unauthorized' });
      return;
    }

    // The spoken language when the owner names it (else detected); only one this server's provider can do.
    const asked = (req.body as { language?: unknown } | undefined)?.language;
    const language = asked === undefined || asked === null || asked === '' ? undefined : canonicalLanguage(asked);
    if (asked !== undefined && asked !== null && asked !== '' && (!language || !offers((await currentLanguageMenu()).transcribe.languages, language))) {
      res.status(400).json({ success: false, code: 'language', message: 'Transcription is not available in that language here. Pick another, or let Cue detect it.' });
      return;
    }

    // AI time is the take's real length, charged to the show's maker. Same path as the automatic start.
    const started = await startTranscription(recording, String(project.userId), language ?? undefined);
    if (!started.ok) {
      res.status(started.status).json({ success: false, message: started.message, ...(started.limit ? { limit: started.limit } : {}), ...(started.code ? { code: started.code } : {}) });
      return;
    }

    res.status(200).json({
      success: true,
      message: 'Transcription started',
      recording: { id: String(recording._id), transcriptStatus: recording.transcriptStatus },
    });
  } catch (error: unknown) {
    logger.error('generateTranscript error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to generate transcript' });
  }
};

export const translateAudioTrack = async (req: Request, res: Response): Promise<void> => {
  try {
    // The recording comes from the URL and must sit in one of the caller's shows.
    const recordingId = req.params.id;
    const { targetLanguage, voiceId } = req.body as { targetLanguage?: unknown; voiceId?: unknown };
    if (typeof targetLanguage !== 'string' || !/^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(targetLanguage) || typeof voiceId !== 'string' || voiceId.length > 100) {
      res.status(400).json({ success: false, message: 'Choose a language and a voice' });
      return;
    }

    const recording = mongoose.Types.ObjectId.isValid(recordingId) ? await Recording.findById(recordingId) : null;
    if (!recording || !(await canInProject(String(req.user?.userId), recording.projectId, actionFor(req)))) {
      res.status(404).json({ success: false, message: 'Recording not found' });
      return;
    }

    const trackId = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

    if (!offers((await currentLanguageMenu()).dub.languages, targetLanguage)) {
      res.status(400).json({ success: false, code: 'language', message: 'Dubbing is not available in that language here' });
      return;
    }
    const trackName = `${recording.name} (${languageName(targetLanguage)})`;

    const existingTrack = recording.tracks.find(
      (t) => t.targetLanguage === targetLanguage && t.voiceId === voiceId && t.type === 'audio'
    );

    let actualTrackId: string;

    if (existingTrack) {
      existingTrack.status = 'processing';
      existingTrack.url = '';
      actualTrackId = existingTrack.id;
    } else {
      recording.tracks.push({
        id: trackId,
        name: trackName,
        type: 'audio',
        url: '',
        duration: 0,
        status: 'processing',
        hidden: false,
        targetLanguage,
        voiceId,
      });
      actualTrackId = trackId;
    }

    await recording.save();

    // The job fills the track it was given: the existing one when this language and voice were made before.
    await audioTranslationQueue.add({ recordingId, targetLanguage, voiceId, trackId: actualTrackId });

    const { QueueManagementService } = await import('../services/queueManagementService');
    await QueueManagementService.broadcastQueuePositions();

    res.status(200).json({
      success: true,
      message: 'Translation started! Track will be ready shortly.',
      audioTrackId: actualTrackId,
    });
  } catch (error: unknown) {
    logger.error('translateAudioTrack error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to start audio translation' });
  }
};

export const deleteRecording = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    const { id } = req.params;

    logger.debug('DELETE /api/recordings/:id', { id });

    // A take already in the Trash is not found here (its own delete-forever lives under /api/trash).
    const recording = await Recording.findOne({ _id: id, ...NOT_TRASHED });
    if (!recording) {
      res.status(404).json({ success: false, message: 'Recording not found' });
      return;
    }

    const project = (await canInProject(user.userId, recording.projectId, 'edit')) ? await Project.findById(recording.projectId) : null;
    if (!project) {
      res.status(403).json({ success: false, message: 'Unauthorized' });
      return;
    }

    if (await isApproved('take', recording._id)) { res.status(409).json({ success: false, code: 'approved', message: LOCKED_MESSAGE }); return; }
    // Into the Trash: hidden everywhere, files kept for 30 days (services/trash/, utils/trashRules.ts).
    await trashTake(recording._id, user.userId);
    void recordActivity({ actorId: user.userId, action: 'take.deleted', target: { kind: 'take', id: recording._id, name: recording.name }, where: { projectId: recording.projectId } });

    res.status(200).json({ success: true, trashed: true, message: 'Moved to the Trash. It is deleted forever after 30 days.' });
  } catch (error: unknown) {
    logger.error('deleteRecording error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to delete recording' });
  }
};

/** POST /api/recordings/:id/keep-arrived: a take whose upload did not finish keeps the tracks that arrived (services/keepArrived.ts). */
export const keepArrivedTracks = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) { res.status(400).json({ success: false, message: 'Invalid id' }); return; }
    const recording = await Recording.findOne({ _id: id, ...NOT_TRASHED }).select('projectId name').lean<{ _id: mongoose.Types.ObjectId; projectId: mongoose.Types.ObjectId; name: string }>();
    if (!recording) { res.status(404).json({ success: false, message: 'Take not found' }); return; }
    if (!(await canInProject(req.user!.userId, recording.projectId, 'edit'))) { res.status(403).json({ success: false, message: 'Unauthorized' }); return; }
    if (await isApproved('take', recording._id)) { res.status(409).json({ success: false, code: 'approved', message: LOCKED_MESSAGE }); return; }
    // keepWhatArrived checks the Trash and the approval lock again, so no other caller can skip them.
    const kept = await keepWhatArrived(id);
    if (!kept.ok) { res.status(kept.status).json({ success: false, message: kept.message, ...(kept.code ? { code: kept.code } : {}) }); return; }
    res.json({ success: true, message: 'Kept what arrived.' });
  } catch (error: unknown) {
    logger.error('keepArrivedTracks error', error as Error);
    res.status(500).json({ success: false, message: 'Could not keep what arrived' });
  }
};
