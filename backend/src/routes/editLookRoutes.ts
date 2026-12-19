import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter, heavyWorkLimiter } from '../middleware/rateLimit';
import { deleteLook, listLooks, lookData, lookUpload, renameLook, uploadLook } from '../controllers/editLookController';

/** The editor's colour looks (.cube LUTs; controllers/editLookController.ts). */
const router = express.Router();

router.post('/', protect, heavyWorkLimiter, lookUpload, uploadLook);
router.get('/', protect, editorLimiter, listLooks);
router.get('/:id/data', protect, editorLimiter, lookData);
router.patch('/:id', protect, editorLimiter, renameLook);
router.delete('/:id', protect, editorLimiter, deleteLook);

export default router;
