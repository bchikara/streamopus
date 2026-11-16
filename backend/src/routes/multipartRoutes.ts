import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { abort, completePart, finalize, initiate, partUrl, status } from '../controllers/multipartController';

const router = Router();

router.post('/', protect, initiate);
router.get('/:uploadId', protect, status);
router.post('/:uploadId/part-url', protect, partUrl);
router.post('/:uploadId/parts', protect, completePart);
router.post('/:uploadId/finalize', protect, finalize);
router.delete('/:uploadId', protect, abort);

export default router;
