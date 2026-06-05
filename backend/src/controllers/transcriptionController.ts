import { Request, Response } from 'express';
import { getIO } from '../services/socketService';
import { logger } from '../utils/logger';

const TRANSCRIPTION_WEBHOOK_SECRET = process.env.TRANSCRIPTION_WEBHOOK_SECRET;

export const receiveTranscriptionProgress = (req: Request, res: Response): void => {
  try {
    // Verify shared secret from Whisper service
    if (TRANSCRIPTION_WEBHOOK_SECRET) {
      const provided = req.headers['x-webhook-secret'];
      if (provided !== TRANSCRIPTION_WEBHOOK_SECRET) {
        res.status(401).json({ success: false, error: 'Unauthorized' });
        return;
      }
    }

    const { recordingId, progress } = req.body;

    if (!recordingId || progress === undefined) {
      res.status(400).json({ success: false, error: 'Missing recordingId or progress in request body' });
      return;
    }

    logger.debug('Whisper progress update', { recordingId, progress });

    const io = getIO();
    io.emit('transcript-progress', {
      recordingId,
      progress,
      status: `Transcribing audio... ${progress}%`,
    });

    res.status(200).json({ success: true, message: 'Progress update received' });
  } catch (error: unknown) {
    logger.error('Transcription progress update error', error as Error);
    res.status(500).json({ success: false, error: error instanceof Error ? error.message : 'Internal server error' });
  }
};
