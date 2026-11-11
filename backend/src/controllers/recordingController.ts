import { Request, Response } from 'express';
import { Types } from 'mongoose';
import { Project, Recording, Edit, Export } from '../models/Project';
import { Track, ITrack as IStudioTrack } from '../models/Track';
import { Transcript } from '../models/Transcript';
import { logger } from '../utils/logger';
import { addTranscriptionJob } from '../queues/transcriptionQueue';
import { audioTranslationQueue } from '../queues/audioTranslationQueue';
import { purgeRecordingData } from '../services/recordingPurge';

export const createStudioRecording = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    const input = req.body;

    logger.debug('POST /api/recordings — createStudioRecording', { projectId: input.projectId });

    const project = await Project.findOne({ _id: input.projectId, userId: user.userId });
    if (!project) {
      res.status(404).json({ success: false, message: 'Project not found or unauthorized' });
      return;
    }

    const { Chunk } = await import('../models/Chunk');

    const recordingStartTime = new Date(Date.now() - input.duration - 5 * 60 * 1000);
    const recordingEndTime = new Date();

    const queryChunks = async () =>
      Chunk.find({
        participantId: input.participantId,
        sessionId: input.sessionId,
        recordingId: null,
        uploadStatus: 'completed',
        createdAt: { $gte: recordingStartTime, $lte: recordingEndTime },
      }).sort({ chunkIndex: 1 });

    let chunks = await queryChunks();

    if (chunks.length === 0) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      chunks = await queryChunks();
      if (chunks.length === 0) {
        res.status(400).json({ success: false, message: 'No chunks found for this recording.' });
        return;
      }
    }

    const recording = new Recording({
      projectId: project._id,
      sessionId: input.sessionId || null,
      name: input.name,
      duration: Math.floor(input.duration / 1000),
      status: 'processing',
      transcriptStatus: 'pending',
      tracks: [],
      trackIds: [],
      participants: [],
      recordingStartedAt: new Date(Date.now() - input.duration),
      recordingEndedAt: new Date(),
    });

    await recording.save();

    await Chunk.updateMany(
      {
        participantId: input.participantId,
        sessionId: input.sessionId,
        recordingId: null,
        createdAt: { $gte: recordingStartTime, $lte: recordingEndTime },
      },
      { recordingId: recording._id }
    );

    project.recordings.push(recording._id as Types.ObjectId);
    await project.save();

    const { addRecordingProcessingJob } = await import('../queues/recordingProcessingQueue');
    await addRecordingProcessingJob(String(recording._id), input.projectId);

    res.status(201).json({
      success: true,
      message: 'Recording created successfully. Processing will begin shortly.',
      recording: {
        id: String(recording._id),
        projectId: recording.projectId,
        name: recording.name,
        duration: recording.duration,
        status: recording.status,
        createdAt: recording.createdAt,
      },
    });
  } catch (error: unknown) {
    logger.error('createStudioRecording error', error as Error);
    const message = error instanceof Error ? error.message : undefined;
    res.status(500).json({ success: false, message: message || 'Failed to create recording' });
  }
};

export const finalizeRecording = async (req: Request, res: Response): Promise<void> => {
  try {
    const user = req.user!;
    const input = req.body;

    logger.debug('POST /api/recordings/finalize — finalizeRecording', { tempRecordingId: input.tempRecordingId });

    const project = await Project.findOne({ _id: input.projectId, userId: user.userId });
    if (!project) {
      res.status(404).json({ success: false, message: 'Project not found or access denied' });
      return;
    }

    const { addFinalizeRecordingJob } = await import('../queues/finalizeRecordingQueue');
    await addFinalizeRecordingJob({
      tempRecordingId: input.tempRecordingId,
      sessionId: input.sessionId,
      projectId: input.projectId,
      participantId: input.participantId,
      duration: input.duration,
      name: input.name,
      expectedChunkCount: input.expectedChunkCount,
    });

    res.status(200).json({
      success: true,
      message: 'Recording finalization queued. You will be notified when processing completes.',
      tempRecordingId: input.tempRecordingId,
    });
  } catch (error: unknown) {
    logger.error('finalizeRecording error', error as Error);
    const message = error instanceof Error ? error.message : undefined;
    res.status(500).json({ success: false, message: message || 'Failed to queue recording finalization' });
  }
};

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
    const { recordingId, targetLanguage, voiceId } = req.body;

    const recording = await Recording.findById(recordingId);
    if (!recording) {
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
