import { Router } from 'express';
import { optionalAuth } from '../middleware/authMiddleware';
import { linkDecisionLimiter, reviewIpLimiter, reviewReadLimiter, reviewWriteLimiter } from '../middleware/rateLimit';
import { reviewDownloadLimiter, reviewUnlockLimiter } from '../middleware/reviewLimits';
import { deleteReviewComment, getReview, getReviewComments, getReviewDownload, getReviewMedia, patchReviewComment, postReviewComment, postReviewHere, postReviewUnlock, postReviewViewed } from '../controllers/reviewController';
import { postReviewApproval } from '../controllers/approvalController';

/** PUBLIC: the review page behind a share link (controllers/reviewController.ts). The token is the permission. */
const router = Router();

router.use(reviewIpLimiter);
router.get('/:token', reviewReadLimiter, optionalAuth, getReview);
router.post('/:token/unlock', reviewUnlockLimiter, postReviewUnlock);
router.get('/:token/comments', reviewReadLimiter, optionalAuth, getReviewComments);
router.get('/:token/download', reviewDownloadLimiter, optionalAuth, getReviewDownload);
router.get('/:token/media/:part', reviewReadLimiter, optionalAuth, getReviewMedia);
router.post('/:token/viewed', reviewReadLimiter, optionalAuth, postReviewViewed);
router.post('/:token/here', reviewReadLimiter, optionalAuth, postReviewHere);
router.post('/:token/comments', reviewWriteLimiter, optionalAuth, postReviewComment);
router.patch('/:token/comments/:id', reviewWriteLimiter, optionalAuth, patchReviewComment);
router.delete('/:token/comments/:id', reviewWriteLimiter, optionalAuth, deleteReviewComment);
router.post('/:token/approval', reviewWriteLimiter, linkDecisionLimiter, optionalAuth, postReviewApproval);

export default router;
