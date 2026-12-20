import { requireActive } from '../middleware/planGate';
import { PAYER } from '../services/billing/payers';
import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { protectOrCamera } from '../middleware/phoneCameraAuth';
import { editorLimiter, heavyWorkLimiter } from '../middleware/rateLimit';
import {
  generateTranscript,
  translateAudioTrack,
  deleteRecording,
  keepArrivedTracks,
} from '../controllers/recordingController';
import { completeTake, getTakeStatus } from '../controllers/takeController';
import { generateRecordingChapters, getRecordingChapters, saveRecordingChapters } from '../controllers/chapterController';
import { generateRecordingMetadata, getRecordingMetadata, patchRecordingMetadata } from '../controllers/metadataController';
import { downloadRepurposePack, generateRepurpose, getRepurpose, patchRepurpose, pushRepurposeNotes, restoreRepurpose } from '../controllers/repurposeController';
import { correctTranscriptWords, updateTranscriptSpeakers } from '../controllers/transcriptCorrectionController';
import { editTranslationLine, getRecordingMarkers, getRecordingTranscript, renameRecording, translateRecordingTranscript } from '../controllers/recordingTranscriptController';
import { createMultitrackTake, getMultitrack, nudgeMultitrack } from '../controllers/multitrackController';
import { getEnhanceAudio, getEnhancedFile, startEnhanceAudio } from '../controllers/audioEnhanceController';
import { deleteTakeChatRoute, exportTakeChat, getTakeChat, getTakeChatPeaks } from '../controllers/takeChatController';
import { getTakeMusic, muteTakeComputerSound } from '../controllers/musicFilterController';
import { postTool } from '../controllers/toolsController';

const router = Router();

// POST /api/recordings/takes/:clientId/complete — assemble a studio take from its segments (S-1)
router.post('/takes/:clientId/complete', protectOrCamera, completeTake);

// GET /api/recordings/takes/:clientId/status — the caller's part of a take: assembling, ready or error
router.get('/takes/:clientId/status', protectOrCamera, getTakeStatus);

// POST /api/recordings/multitrack — several files of one moment as one take (a slot per file, then each upload)
router.post('/multitrack', protect, requireActive('upload', PAYER.projectBody), editorLimiter, createMultitrackTake);

// GET /api/recordings/:id/multitrack — where each file went and how sure
router.get('/:id/multitrack', protect, getMultitrack);

// POST /api/recordings/:id/multitrack/nudge — move files by hand; the take is built again
router.post('/:id/multitrack/nudge', protect, heavyWorkLimiter, nudgeMultitrack);

// GET /api/recordings/:id/transcript — status and words (Library session page)
router.get('/:id/transcript', protect, getRecordingTranscript);

// PATCH /api/recordings/:id/transcript/words — the owner corrects words (applies to the whole take)
router.patch('/:id/transcript/words', protect, editorLimiter, correctTranscriptWords);

// PATCH /api/recordings/:id/transcript/speakers — name a speaker or merge two (words keep their labels)
router.patch('/:id/transcript/speakers', protect, editorLimiter, updateTranscriptSpeakers);

// GET /api/recordings/:id/stream-chat — viewer chat saved with the take, in take order (Library, editor)
router.get('/:id/stream-chat', protect, getTakeChat);
// GET /api/recordings/:id/stream-chat/export?format=csv|json — the same as a download
router.get('/:id/stream-chat/export', protect, exportTakeChat);
// GET /api/recordings/:id/chat-peaks — where the take's stream chat spiked (editor timeline)
router.get('/:id/chat-peaks', protect, getTakeChatPeaks);
// DELETE /api/recordings/:id/stream-chat — delete the take's saved chat (editors)
router.delete('/:id/stream-chat', protect, editorLimiter, deleteTakeChatRoute);

// GET /api/recordings/:id/markers — moments marked during the take
router.get('/:id/markers', protect, getRecordingMarkers);

// GET /api/recordings/:id/chapters — where each topic starts, with titles
router.get('/:id/chapters', protect, getRecordingChapters);

// PUT /api/recordings/:id/chapters — save the list as the owner edited it
router.put('/:id/chapters', protect, saveRecordingChapters);

// POST /api/recordings/:id/chapters/generate — make Cue's draft again
router.post('/:id/chapters/generate', protect, requireActive('ai', PAYER.recordingParam), generateRecordingChapters);

// GET /api/recordings/:id/music — what may be music in the take (warning, publish reminder, muted stretches)
router.get('/:id/music', protect, getTakeMusic);

// POST /api/recordings/:id/music/mute — silence stretches of the take's computer sound (editors and up)
router.post('/:id/music/mute', protect, requireActive('ai', PAYER.recordingParam), heavyWorkLimiter, muteTakeComputerSound);

// GET /api/recordings/:id/metadata — AI-written titles, description, tags and platform copy (and whether AI writing is on)
router.get('/:id/metadata', protect, getRecordingMetadata);

// PATCH /api/recordings/:id/metadata — the owner picks a title or edits the copy
router.patch('/:id/metadata', protect, editorLimiter, patchRecordingMetadata);

// POST /api/recordings/:id/metadata/generate — write the copy from the transcript (503 when no AI key is set)
router.post('/:id/metadata/generate', protect, requireActive('ai', PAYER.recordingParam), heavyWorkLimiter, generateRecordingMetadata);

// GET /api/recordings/:id/repurpose — show notes, blog, newsletter, X thread and LinkedIn drafts, whether AI writing is on, and this take's podcast episodes
router.get('/:id/repurpose', protect, getRepurpose);

// GET /api/recordings/:id/repurpose/pack — one ZIP of the written drafts and the caller's quote cards of this take
router.get('/:id/repurpose/pack', protect, editorLimiter, downloadRepurposePack);

// POST /api/recordings/:id/repurpose/show-notes/episode — copy the show notes into a podcast episode made from this take
router.post('/:id/repurpose/show-notes/episode', protect, editorLimiter, pushRepurposeNotes);

// POST /api/recordings/:id/repurpose/:kind/generate — write a draft {mode: 'ai' (503 without a key) | 'starter' (no AI), replace?}
router.post('/:id/repurpose/:kind/generate', protect, requireActive('ai', PAYER.recordingParam), heavyWorkLimiter, generateRepurpose);

// POST /api/recordings/:id/repurpose/:kind/restore — put an earlier version back {version}
router.post('/:id/repurpose/:kind/restore', protect, editorLimiter, restoreRepurpose);

// PATCH /api/recordings/:id/repurpose/:kind — the owner's text {body}
router.patch('/:id/repurpose/:kind', protect, editorLimiter, patchRepurpose);

// POST /api/recordings/:id/transcript/translations — translate the transcript on the server and keep it
router.post('/:id/transcript/translations', protect, requireActive('ai', PAYER.recordingParam), heavyWorkLimiter, translateRecordingTranscript);

// PATCH /api/recordings/:id/transcript/translations/:language/lines/:index — fix one translated line (dub review)
router.patch('/:id/transcript/translations/:language/lines/:index', protect, editorLimiter, editTranslationLine);

// POST /api/recordings/:id/transcript — trigger transcription
router.post('/:id/transcript', protect, requireActive('ai', PAYER.recordingParam), heavyWorkLimiter, generateTranscript);

// POST /api/recordings/:id/translate — start audio track translation
router.post('/:id/translate', protect, requireActive('ai', PAYER.recordingParam), heavyWorkLimiter, translateAudioTrack);

// PATCH /api/recordings/:id — rename a take
// Audio enhance: one-click podcast-ready sound for a take, original kept (services/audioEnhance/).
router.get('/:id/enhance-audio', protect, getEnhanceAudio);
router.post('/:id/enhance-audio', protect, requireActive('ai', PAYER.recordingParam), heavyWorkLimiter, startEnhanceAudio);
// POST /api/recordings/:id/tools/:tool — one press of a tool (Tools hub, Drop a file, quick actions, ⌘K)
router.post('/:id/tools/:tool', protect, requireActive('ai', PAYER.recordingParam), heavyWorkLimiter, postTool);
router.get('/:id/enhance-audio/:target/:file', protect, getEnhancedFile);

// A take whose upload did not finish keeps the tracks that arrived.
router.post('/:id/keep-arrived', protect, editorLimiter, keepArrivedTracks);

router.patch('/:id', protect, renameRecording);

// DELETE /api/recordings/:id
router.delete('/:id', protect, deleteRecording);

export default router;
