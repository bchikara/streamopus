import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter } from '../middleware/rateLimit';
import { emptyTrash, getTrash, purgeItem, restoreItem } from '../controllers/trashController';

/** The Library's Trash (/api/trash): takes, edits and podcast episodes kept 30 days after delete (utils/trashRules.ts). */
const router = express.Router();
router.use(protect, editorLimiter);

router.get('/', getTrash);
router.delete('/', emptyTrash);
router.post('/:kind/:id/restore', restoreItem);
router.delete('/:kind/:id', purgeItem);

export default router;
