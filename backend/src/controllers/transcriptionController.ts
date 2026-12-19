import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { getIOSafe } from '../services/socketService';
import { Project, Recording } from '../models/Project';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { sharedSecretOk } from '../utils/sharedSecret';

/**
 * Progress from the transcription service. It carries the shared secret
 * (always required in production), and the update goes only to the person
 * whose recording it is, never to everyone connected.
 */
export const receiveTranscriptionProgress = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!sharedSecretOk(env.TRANSCRIPTION_WEBHOOK_SECRET, req.headers['x-webhook-secret'], env.NODE_ENV === 'production')) {
      res.status(401).json({ success: false, error: 'Unauthorized' });
      return;
    }

    const { recordingId, progress } = req.body as { recordingId?: unknown; progress?: unknown };
    const pct = Number(progress);
    if (typeof recordingId !== 'string' || !mongoose.Types.ObjectId.isValid(recordingId) || !Number.isFinite(pct)) {
      res.status(400).json({ success: false, error: 'recordingId and progress are required' });
      return;
    }

    const recording = await Recording.findById(recordingId).select('projectId');
    const project = recording && (await Project.findById(recording.projectId).select('userId'));
    if (project) {
      getIOSafe()?.to(`user:${String(project.userId)}`).emit('transcript-progress', {
        recordingId,
        progress: pct,
        status: `Transcribing audio... ${pct}%`,
      });
    }
    logger.debug('Whisper progress update', { recordingId, progress: pct });
    res.status(200).json({ success: true });
  } catch (error: unknown) {
    logger.error('Transcription progress update error', error as Error);
    res.status(500).json({ success: false, error: 'Internal server error' });
  }
};
