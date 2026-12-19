import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { postFakeModel } from '../controllers/editAssistController';

/**
 * Browser-test hook for "Ask the editor" (/api/dev/assist, mounted only
 * outside production in server.ts): a fixed model answer for the caller only
 * (services/editAssist/devModel.ts).
 */
const router = express.Router();
router.use(protect);
router.post('/model', postFakeModel);

export default router;
