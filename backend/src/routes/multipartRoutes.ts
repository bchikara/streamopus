import { Router } from 'express';
import { protectOrDevice as protectOrPhone } from '../middleware/phoneCameraAuth';
import { abort, completePart, finalize, initiate, listOpen, partUrl, status } from '../controllers/multipartController';

/** Signed in, a phone holding a "From your phone" link, or a phone camera (each limited by the controller to its show or take and its own uploads). */
const router = Router();

router.get('/', protectOrPhone, listOpen);
router.post('/', protectOrPhone, initiate);
router.get('/:uploadId', protectOrPhone, status);
router.post('/:uploadId/part-url', protectOrPhone, partUrl);
router.post('/:uploadId/parts', protectOrPhone, completePart);
router.post('/:uploadId/finalize', protectOrPhone, finalize);
router.delete('/:uploadId', protectOrPhone, abort);

export default router;
