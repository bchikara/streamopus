import { internalIdempotency } from '../middleware/idempotency';
import { requireActive } from '../middleware/planGate';
import { PAYER } from '../services/billing/payers';
import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { heavyWorkLimiter } from '../middleware/rateLimit';
import {
  listClips,
  detectClipsForRecording,
  updateClip,
  renderClipById,
  getClipDownloadUrl,
} from '../controllers/clipController';
import { fitClipToFormats, setClipFormats } from '../controllers/clipFormatController';
import { createAudiogram, getAudiogramOptions, updateAudiogram } from '../controllers/audiogramController';
import { deleteClipPreset, listClipPresets, saveClipPreset } from '../controllers/clipPresetController';
import { getClipAutoFrame } from '../controllers/clipAutoFrameController';
import { getMoments, scoreMoments } from '../controllers/clipMomentController';
import { getDirectOptions, postDirect, postSelection } from '../controllers/clipDirectController';
import { adjustClip, getClip, getClipReview, resetClipAdjust, setCropForRecording } from '../controllers/clipAdjustController';

const router = Router();

// GET /api/clips?recordingId=&status=&limit= — clips for the signed-in user
router.get('/', protect, listClips);

// POST /api/clips/detect — (re)run detection for a recording
router.post('/detect', protect, requireActive('ai', PAYER.recordingBody), heavyWorkLimiter, internalIdempotency(), detectClipsForRecording);

// Directed clipping: a prompt, a length range and a count, or a transcript selection (controllers/clipDirectController.ts)
router.get('/direct/options', protect, getDirectOptions);
router.post('/direct', protect, requireActive('ai', PAYER.recordingBody), heavyWorkLimiter, postDirect);
router.post('/selection', protect, requireActive('ai', PAYER.recordingBody), heavyWorkLimiter, internalIdempotency(), postSelection);

// PATCH /api/clips/:id — rename, or keep vs. discard
router.patch('/:id', protect, updateClip);

// POST /api/clips/crop — one crop position for every clip of a recording
router.post('/crop', protect, setCropForRecording);

// GET|POST /api/clips/presets, DELETE /api/clips/presets/:presetId — saved clip extras (hook, end card, zoom, music)
router.get('/presets', protect, listClipPresets);
router.post('/presets', protect, saveClipPreset);
router.delete('/presets/:presetId', protect, deleteClipPreset);

// GET /api/clips/moments?recordingId= — each candidate's label, score and reason (AI when scored, else from the transcript)
router.get('/moments', protect, getMoments);

// POST /api/clips/moments/score — the AI moment pass for a take (503 ai-unavailable while AI writing is off)
router.post('/moments/score', protect, requireActive('ai', PAYER.recordingBody), heavyWorkLimiter, scoreMoments);

// GET /api/clips/audiogram/options?recordingId= — the look a new audiogram starts with
router.get('/audiogram/options', protect, getAudiogramOptions);

// POST /api/clips/audiogram — an audiogram from a clip or a part of a take (render: true makes it now)
router.post('/audiogram', protect, requireActive('export', PAYER.clipOrRecordingBody), heavyWorkLimiter, createAudiogram);

// PATCH /api/clips/:id/audiogram — an audiogram's shapes, background, waveform, title and speaker
router.patch('/:id/audiogram', protect, updateAudiogram);

// GET /api/clips/:id — one clip (polled while it renders)
router.get('/:id', protect, getClip);

// GET /api/clips/:id/review — the track to preview, the words around the clip, the limits
router.get('/:id/review', protect, getClipReview);

// PATCH /api/clips/:id/adjust — save the person's start, end and crop position
router.patch('/:id/adjust', protect, adjustClip);

// DELETE /api/clips/:id/adjust — back to the suggestion
router.delete('/:id/adjust', protect, resetClipAdjust);

// POST /api/clips/:id/auto-frame — where Auto-frame faces puts the crop (finds the faces once, kept on the clip)
router.post('/:id/auto-frame', protect, requireActive('ai', PAYER.clipParam), heavyWorkLimiter, getClipAutoFrame);

// PATCH /api/clips/:id/formats — the platforms it will be posted to, and their shapes
router.patch('/:id/formats', protect, setClipFormats);

// POST /api/clips/:id/fit — Trim to fit the tightest chosen platform
router.post('/:id/fit', protect, requireActive('export', PAYER.clipParam), fitClipToFormats);

// POST /api/clips/:id/render — cut the kept clip in every shape its platforms need
router.post('/:id/render', protect, requireActive('export', PAYER.clipParam), heavyWorkLimiter, internalIdempotency(), renderClipById);

// GET /api/clips/:id/download?aspect=1:1 — short-lived signed URL for a rendered clip (the main file without aspect)
router.get('/:id/download', protect, getClipDownloadUrl);

export default router;
