import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import {
  createStudioRecording,
  finalizeRecording,
  generateTranscript,
  translateAudioTrack,
  deleteRecording,
} from '../controllers/recordingController';

const router = Router();

// POST /api/recordings — create a studio recording
router.post('/', protect, createStudioRecording);

// POST /api/recordings/finalize — queue finalization of a distributed recording
router.post('/finalize', protect, finalizeRecording);

// POST /api/recordings/:id/transcript — trigger transcription
router.post('/:id/transcript', protect, generateTranscript);

// POST /api/recordings/:id/translate — start audio track translation
router.post('/:id/translate', protect, translateAudioTrack);

// DELETE /api/recordings/:id
router.delete('/:id', protect, deleteRecording);

export default router;
