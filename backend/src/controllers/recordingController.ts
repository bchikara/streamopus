import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Project, Recording, Edit, Export } from '../models/Project';
import { Track, ITrack as IStudioTrack } from '../models/Track';
import { Transcript } from '../models/Transcript';
import { logger } from '../utils/logger';
import { addTranscriptionJob } from '../queues/transcriptionQueue';
import { audioTranslationQueue } from '../queues/audioTranslationQueue';
import { purgeRecordingData } from '../services/recordingPurge';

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

    const project = await Project.findOne({ _id: recording.projectId, userId: user.userId });
    if (!project) {
      res.status(403).json({ success: false, message: 'Unauthorized' });
      return;
    }

    if (recording.transcriptStatus === 'processing') {
      res.status(409).json({ success: false, message: 'Transcription already in progress' });
      return;
    }

    type TranscribableTrack = Pick<IStudioTrack, 'type' | 'status'> & { s3Key?: string };
    let tracks: TranscribableTrack[] = [];
    if (recording.trackIds && recording.trackIds.length > 0) {
      tracks = await Track.find({ recordingId: recording._id, status: { $ne: 'error' } }).lean();
    } else if (recording.tracks && Array.isArray(recording.tracks)) {
      tracks = recording.tracks;
    }

    const audioTrack = tracks.find(
      (t) => (t.type === 'audio' || t.type === 'video') && t.status === 'ready'
    );

    if (!audioTrack) {
      res.status(400).json({ success: false, message: 'No audio track available for transcription' });
      return;
    }

    const s3Key = audioTrack.s3Key;
    if (!s3Key) {
      res.status(400).json({ success: false, message: 'Track file not yet available in storage' });
      return;
    }

    const { R2FileManager } = await import('../services/r2Service');
    const audioFilePath = await R2FileManager.downloadFromR2(s3Key);

    recording.transcriptStatus = 'queued';
    await recording.save();

    await addTranscriptionJob(recordingId, audioFilePath);

    res.status(200).json({
      success: true,
      message: 'Transcription started',
      recording: { id: String(recording._id), transcriptStatus: recording.transcriptStatus },
    });
  } catch (error: unknown) {
    logger.error('generateTranscript error', error as Error);
    const message = error instanceof Error ? error.message : undefined;
    res.status(500).json({ success: false, message: message || 'Failed to generate transcript' });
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
    if (!recording || !(await Project.exists({ _id: recording.projectId, userId: req.user?.userId }))) {
      res.status(404).json({ success: false, message: 'Recording not found' });
      return;
    }

    const trackId = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

    const languageNames: Record<string, string> = {
      en: 'English', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian',
      pt: 'Portuguese', ru: 'Russian', ja: 'Japanese', ko: 'Korean',
      zh: 'Chinese', ar: 'Arabic', hi: 'Hindi',
    };

    const languageName = languageNames[targetLanguage] || targetLanguage.toUpperCase();
    const trackName = `${recording.name} (${languageName})`;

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

    await audioTranslationQueue.add({ recordingId, targetLanguage, voiceId, trackId });

    const { QueueManagementService } = await import('../services/queueManagementService');
    await QueueManagementService.broadcastQueuePositions();

    res.status(200).json({
      success: true,
      message: 'Translation started! Track will be ready shortly.',
      audioTrackId: actualTrackId,
    });
  } catch (error: unknown) {
    logger.error('translateAudioTrack error', error as Error);
    const message = error instanceof Error ? error.message : undefined;
    res.status(500).json({ success: false, message: message || 'Failed to start audio translation' });
  }
};

export const deleteRecording = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    const { id } = req.params;

    logger.debug('DELETE /api/recordings/:id', { id });

    const recording = await Recording.findById(id);
    if (!recording) {
      res.status(404).json({ success: false, message: 'Recording not found' });
      return;
    }

    const project = await Project.findOne({ _id: recording.projectId, userId: user.userId });
    if (!project) {
      res.status(403).json({ success: false, message: 'Unauthorized' });
      return;
    }

    const { QueueManagementService } = await import('../services/queueManagementService');
    await QueueManagementService.cancelExtractionJobs(id);
    await QueueManagementService.cancelTranscriptionJobs(id);
    await QueueManagementService.cancelTranslationJobs(id);
    await QueueManagementService.cancelWaveformJobs(id);

    const { WaveformCache } = await import('../services/waveformCache');
    for (const track of recording.tracks) {
      if (track.id) await WaveformCache.invalidate(track.id);
    }

    const studioTracks = await Track.find({ recordingId: id });
    for (const track of studioTracks) {
      await WaveformCache.invalidate(String(track._id));
    }

    await Edit.deleteMany({ recordingId: id });
    await Export.deleteMany({ recordingId: id });

    if (recording.transcriptId) {
      await Transcript.findByIdAndDelete(recording.transcriptId).catch((e) =>
        logger.warn('Failed to delete transcript', { error: (e as Error).message })
      );
    }

    // Tracks, clips, uploads and their stored files go with the recording.
    const purged = await purgeRecordingData(recording);

    const fs = await import('fs');
    const path = await import('path');
    for (const track of recording.tracks) {
      if (track.url) {
        try {
          const filePath = path.join(process.cwd(), track.url);
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
        } catch (e) {
          logger.warn(`Failed to delete file ${track.url}`, { error: (e as Error).message });
        }
      }
    }

    project.recordings = project.recordings.filter((recId) => String(recId) !== id);
    await project.save();

    await Recording.deleteOne({ _id: id });

    await QueueManagementService.broadcastQueuePositions();

    res.status(200).json({ success: true, message: 'Recording deleted successfully', filesRemoved: purged.files, filesNotRemoved: purged.failed });
  } catch (error: unknown) {
    logger.error('deleteRecording error', error as Error);
    const message = error instanceof Error ? error.message : undefined;
    res.status(500).json({ success: false, message: message || 'Failed to delete recording' });
  }
};
