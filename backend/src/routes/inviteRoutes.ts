import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { sendInvite } from '../controllers/inviteController';

const router = express.Router();

router.post('/send', protect, sendInvite);

export default router;
