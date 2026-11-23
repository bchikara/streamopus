import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter, heavyWorkLimiter } from '../middleware/rateLimit';
import { deleteSound, listSounds, playSound, renameSound, soundPeaks, soundUpload, uploadSound } from '../controllers/editSoundController';

/** The editor's sound library (controllers/editSoundController.ts). */
const router = express.Router();

router.post('/', protect, heavyWorkLimiter, soundUpload, uploadSound);
router.get('/', protect, editorLimiter, listSounds);
router.get('/file/:file', protect, playSound);
router.get('/:id/peaks', protect, editorLimiter, soundPeaks);
router.patch('/:id', protect, editorLimiter, renameSound);
router.delete('/:id', protect, editorLimiter, deleteSound);

export default router;
