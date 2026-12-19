import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { getStreamChat, injectStreamChat } from '../controllers/streamChatController';

/** /api/stream-chat (host and producers). */
const router = Router();
router.get('/:sessionId', protect, (req, res, next) => { getStreamChat(req, res).catch(next); });
export default router;

/** /api/dev/stream-chat: fake platform messages for browser tests; mounted only outside production (server.ts). */
export const streamChatDevRouter = Router();
streamChatDevRouter.post('/:sessionId/inject', protect, (req, res, next) => { injectStreamChat(req, res).catch(next); });
