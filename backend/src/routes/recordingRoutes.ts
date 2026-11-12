import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import {
  createStudioRecording,
  finalizeRecording,
  generateTranscript,
  translateAudioTrack,
  deleteRecording,
} from '../controllers/recordingController';
import { completeTake, getTakeStatus } from '../controllers/takeController';

const router = Router();

// POST /api/recordings/takes/:clientId/complete — assemble a studio take from its segments (S-1)
router.post('/takes/:clientId/complete', protect, completeTake);

// GET /api/recordings/takes/:clientId/status — the caller's part of a take: assembling, ready or error
router.get('/takes/:clientId/status', protect, getTakeStatus);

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
