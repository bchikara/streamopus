import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { meetingChunkLimiter } from '../middleware/rateLimit';
import { deleteMeeting, getLiveMeeting, getMeeting, listMeetings, postChunk, postOptOut, postPause } from '../controllers/meetingController';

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

// Saved transcripts: the host's list; one meeting for the host and the people who were in it.
router.get('/', protect, listMeetings);
router.get('/:id', protect, getMeeting);
router.delete('/:id', protect, deleteMeeting);

export default router;
