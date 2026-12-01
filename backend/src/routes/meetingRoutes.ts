import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { meetingAssistantLimiter, meetingChunkLimiter, meetingFollowUpLimiter, meetingSearchLimiter } from '../middleware/rateLimit';
import {
  getActionsExport, getFollowUp, postDraft, postSend, putFollowUp, putReminder,
} from '../controllers/meetingFollowUpController';
import { deleteAsk, getAssistant, postAsk, postVoice, putAssistant } from '../controllers/meetingAssistantController';
import { deleteMeeting, getLiveMeeting, getMeeting, listMeetings, postChunk, postOptOut, postPause } from '../controllers/meetingController';
import {
  deleteShare, deleteSharedPerson, getNotes, getShare, patchAction, postOpenShared, postShare, postWrite, putNotes,
} from '../controllers/meetingNotesController';
import { askAcrossMeetings, searchAcrossMeetings } from '../controllers/meetingSearchController';

const router = express.Router();

// Live: anyone in the meeting's session. Chunks are raw audio (one short window of the caller's own mic).
router.get('/session/:sessionId', protect, getLiveMeeting);
router.post('/session/:sessionId/pause', protect, postPause);
router.post('/session/:sessionId/opt-out', protect, postOptOut);
router.post(
  '/session/:sessionId/chunks',
  protect,
  meetingChunkLimiter,
  express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '2mb' }),
  postChunk,
);

// The live assistant: answers from the transcript so far; a spoken question is raw audio, transcribed and dropped.
router.get('/session/:sessionId/assistant', protect, getAssistant);
router.put('/session/:sessionId/assistant', protect, putAssistant);
router.post('/session/:sessionId/assistant/ask', protect, meetingAssistantLimiter, postAsk);
router.post(
  '/session/:sessionId/assistant/voice',
  protect,
  meetingAssistantLimiter,
  express.raw({ type: ['audio/*', 'application/octet-stream'], limit: '1mb' }),
  postVoice,
);
router.delete('/session/:sessionId/assistant/asks/:askId', protect, deleteAsk);

// Saved transcripts: the host's list; one meeting for the host and the people who were in it.
router.get('/', protect, listMeetings);
// Across the caller's meetings (hosted, in, or shared on). Before /:id.
router.get('/search', protect, meetingSearchLimiter, searchAcrossMeetings);
router.post('/ask', protect, meetingSearchLimiter, askAcrossMeetings);
router.get('/:id', protect, getMeeting);
router.delete('/:id', protect, deleteMeeting);

// Notes (summary, decisions, action items): readers read and tick; the host edits and rewrites.
router.get('/:id/notes', protect, getNotes);
router.put('/:id/notes', protect, putNotes);
router.patch('/:id/notes/actions/:actionId', protect, patchAction);
router.post('/:id/notes/write', protect, meetingSearchLimiter, postWrite);

// Follow-ups: the host's email (sent only on Send), due-date reminders, and the action items as files (any reader).
router.get('/:id/follow-up', protect, getFollowUp);
router.put('/:id/follow-up', protect, putFollowUp);
router.post('/:id/follow-up/draft', protect, meetingSearchLimiter, postDraft);
router.post('/:id/follow-up/send', protect, meetingFollowUpLimiter, postSend);
router.put('/:id/reminders/:actionId', protect, putReminder);
router.get('/:id/actions/export', protect, getActionsExport);

// Share by link (no email): the host turns it on or off; a signed-in teammate who opens it becomes a reader.
router.get('/:id/share', protect, getShare);
router.post('/:id/share', protect, postShare);
router.delete('/:id/share', protect, deleteShare);
router.delete('/:id/share/:userId', protect, deleteSharedPerson);
router.post('/:id/open-shared', protect, meetingSearchLimiter, postOpenShared);

export default router;
