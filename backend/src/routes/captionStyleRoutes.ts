import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter } from '../middleware/rateLimit';
import { deleteCaptionStyle, listCaptionStyles, saveCaptionStyle } from '../controllers/captionStyleController';

/** /api/caption-styles: the signed-in person's saved caption looks. */
const router = Router();
router.use(protect, editorLimiter);
router.get('/', listCaptionStyles);
router.post('/', saveCaptionStyle);
router.delete('/:id', deleteCaptionStyle);
export default router;
