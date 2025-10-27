import { Router, Request, Response } from 'express';
import { getIO } from '../services/socketService';

const router = Router();

/**
 * POST /api/transcription/progress
 * Receive progress updates from Whisper transcription service
 *
 * This endpoint is called by the Whisper service (port 5002) to send
 * real-time progress updates during audio transcription.
 */
router.post('/progress', (req: Request, res: Response) => {
  try {
    const { recordingId, progress } = req.body;

    if (!recordingId || progress === undefined) {
      return res.status(400).json({
        success: false,
        error: 'Missing recordingId or progress in request body',
      });
    }

    console.log(`📊 Received Whisper progress update: ${progress}% for recording ${recordingId}`);

    // Emit progress via WebSocket to frontend
    const io = getIO();
    io.emit('transcript-progress', {
      recordingId,
      progress,
      status: `Transcribing audio... ${progress}%`,
    });

    res.status(200).json({
      success: true,
      message: 'Progress update received',
    });
  } catch (error: any) {
    console.error('❌ Error handling progress update:', error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

export default router;
