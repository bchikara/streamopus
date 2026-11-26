import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { phoneOnly } from '../middleware/phoneUploadAuth';
import { heavyWorkLimiter, phoneLinkIpLimiter } from '../middleware/rateLimit';
import { createLink, linkStatus, phoneInfo, revokeLink } from '../controllers/phoneUploadController';

/** "From your phone" links (services/phoneUpload.ts); the files go through /api/uploads/multipart. */
const router = Router();

router.get('/phone/me', phoneLinkIpLimiter, phoneOnly, phoneInfo);
router.post('/', protect, heavyWorkLimiter, createLink);
router.get('/:id', protect, linkStatus);
router.delete('/:id', protect, revokeLink);

export default router;
