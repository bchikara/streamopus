import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { deleteExport } from '../controllers/editExportController';

const router = express.Router();

router.delete('/:id', protect, deleteExport);

export default router;
