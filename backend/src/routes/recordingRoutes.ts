import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { heavyWorkLimiter } from '../middleware/rateLimit';
import {
  generateTranscript,
  translateAudioTrack,
  deleteRecording,
} from '../controllers/recordingController';
import { completeTake, getTakeStatus } from '../controllers/takeController';
import { getRecordingMarkers, getRecordingTranscript, renameRecording, translateRecordingTranscript } from '../controllers/recordingTranscriptController';

const router = Router();

// POST /api/recordings/takes/:clientId/complete — assemble a studio take from its segments (S-1)
router.post('/takes/:clientId/complete', protect, completeTake);

// GET /api/recordings/takes/:clientId/status — the caller's part of a take: assembling, ready or error
router.get('/takes/:clientId/status', protect, getTakeStatus);

// GET /api/recordings/:id/transcript — status and words (Library session page)
router.get('/:id/transcript', protect, getRecordingTranscript);

// GET /api/recordings/:id/markers — moments marked during the take
router.get('/:id/markers', protect, getRecordingMarkers);

// POST /api/recordings/:id/transcript/translations — translate the transcript on the server and keep it
router.post('/:id/transcript/translations', protect, heavyWorkLimiter, translateRecordingTranscript);

// POST /api/recordings/:id/transcript — trigger transcription
router.post('/:id/transcript', protect, heavyWorkLimiter, generateTranscript);

// POST /api/recordings/:id/translate — start audio track translation
router.post('/:id/translate', protect, heavyWorkLimiter, translateAudioTrack);

// PATCH /api/recordings/:id — rename a take
router.patch('/:id', protect, renameRecording);

// DELETE /api/recordings/:id
router.delete('/:id', protect, deleteRecording);

export default router;
