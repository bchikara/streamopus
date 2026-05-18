import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { deleteEdit } from '../controllers/editExportController';

const router = express.Router();

router.delete('/:id', protect, deleteEdit);

export default router;
