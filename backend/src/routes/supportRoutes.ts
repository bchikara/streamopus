import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { supportMessageLimiter, supportTeamLimiter, supportThreadLimiter } from '../middleware/rateLimit';
import {
  addSupportMessage, createSupportThread, getSupportThread, listThreads, requireSupportKey, teamGetThread, teamReply,
} from '../controllers/supportController';
import {
  staffGet, staffList, staffMe, staffNote, staffPostNotice, staffReply, staffResolveNotice, staffUpdate,
} from '../controllers/supportStaffController';
import { supportInbound } from '../controllers/supportInboundController';
import { requireSupportStaff } from '../services/support/supportStaff';

const router = Router();

// Scripts and outside help desks: shared key in X-Support-Key, off without SUPPORT_REPLY_KEY. Audited.
router.get('/internal/threads/:id', supportTeamLimiter, requireSupportKey, teamGetThread);
router.post('/internal/threads/:id/replies', supportTeamLimiter, requireSupportKey, teamReply);

// Emailed replies from the mail provider's inbound webhook (off without SUPPORT_INBOUND_*).
router.post('/inbound', supportTeamLimiter, supportInbound);

// The staff inbox: signed in AND listed in SUPPORT_STAFF_IDS (or ADMIN_USER_ID). Every read and change audited.
router.get('/staff/me', protect, staffMe);
router.get('/staff/threads', protect, supportTeamLimiter, requireSupportStaff, staffList);
router.get('/staff/threads/:id', protect, supportTeamLimiter, requireSupportStaff, staffGet);
router.post('/staff/threads/:id/replies', protect, supportTeamLimiter, requireSupportStaff, staffReply);
router.post('/staff/threads/:id/notes', protect, supportTeamLimiter, requireSupportStaff, staffNote);
router.patch('/staff/threads/:id', protect, supportTeamLimiter, requireSupportStaff, staffUpdate);
router.post('/staff/notice', protect, supportTeamLimiter, requireSupportStaff, staffPostNotice);
router.delete('/staff/notice', protect, supportTeamLimiter, requireSupportStaff, staffResolveNotice);

router.get('/threads', protect, listThreads);
router.post('/threads', protect, supportThreadLimiter, createSupportThread);
router.get('/threads/:id', protect, getSupportThread);
router.post('/threads/:id/messages', protect, supportMessageLimiter, addSupportMessage);

export default router;
