import { Router } from 'express';
import { protectOrPhone } from '../middleware/phoneUploadAuth';
import { abort, completePart, finalize, initiate, listOpen, partUrl, status } from '../controllers/multipartController';

/** Signed in, or a phone holding a "From your phone" link (limited to its show and its own uploads by the controller). */
const router = Router();

router.get('/', protectOrPhone, listOpen);
router.post('/', protectOrPhone, initiate);
router.get('/:uploadId', protectOrPhone, status);
router.post('/:uploadId/part-url', protectOrPhone, partUrl);
router.post('/:uploadId/parts', protectOrPhone, completePart);
router.post('/:uploadId/finalize', protectOrPhone, finalize);
router.delete('/:uploadId', protectOrPhone, abort);

export default router;
