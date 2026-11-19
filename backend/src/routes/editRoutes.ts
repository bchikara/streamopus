import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter } from '../middleware/rateLimit';
import { createEdit, deleteEdit, duplicateEdit, editBodyLimit, getEdit, listEdits, saveEdit } from '../controllers/editController';

const router = express.Router();

router.use(protect, editorLimiter);
router.post('/', editBodyLimit, createEdit);
router.get('/', listEdits);
router.get('/:id', getEdit);
router.put('/:id', editBodyLimit, saveEdit);
router.post('/:id/duplicate', duplicateEdit);
router.delete('/:id', deleteEdit);

export default router;
