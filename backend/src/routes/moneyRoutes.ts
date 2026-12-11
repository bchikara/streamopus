import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { memberJoinLimiter, memberLinkLimiter, memberPageLimiter, moneyPublicLimiter, moneyWriteLimiter, tipStartLimiter } from '../middleware/moneyLimits';
import {
  getCreatorPage, getMember, getMembers, getSettings, getTiers, getTips, patchSettings, patchTier, postJoin, postMemberCancel,
  postMemberKeep, postMemberLink, postMemberPortal, postMemberWatch, postTier, postTip, postTipRefund,
} from '../controllers/moneyController';

/** Tips and memberships (/api/money; mon-tips, mon-memberships). Connect events arrive on /api/payments/webhook. */
const router = express.Router();

const own = [protect, fullAccountOnly, moneyWriteLimiter];
router.get('/settings', ...own, getSettings);
router.patch('/settings', ...own, patchSettings);
router.get('/tips', ...own, getTips);
router.post('/tips/:id/refund', ...own, postTipRefund);
router.get('/tiers', ...own, getTiers);
router.post('/tiers', ...own, postTier);
router.patch('/tiers/:id', ...own, patchTier);
router.get('/members', ...own, getMembers);

router.post('/public/link', memberLinkLimiter, postMemberLink);
router.get('/public/:publicId', moneyPublicLimiter, getCreatorPage);
router.post('/public/:publicId/tips', tipStartLimiter, postTip);
router.post('/public/:publicId/members', memberJoinLimiter, postJoin);

router.get('/member/:key', memberPageLimiter, getMember);
router.post('/member/:key/cancel', memberPageLimiter, postMemberCancel);
router.post('/member/:key/keep', memberPageLimiter, postMemberKeep);
router.post('/member/:key/portal', memberPageLimiter, postMemberPortal);
router.post('/member/:key/watch/:publicId', memberPageLimiter, postMemberWatch);

export default router;
