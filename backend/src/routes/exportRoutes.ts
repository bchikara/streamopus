import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter } from '../middleware/rateLimit';
import { cancelExportRequest, deleteExport, downloadExport, getExport } from '../controllers/editExportController';

const router = express.Router();

router.use(protect, editorLimiter);
router.get('/:id', getExport);
router.get('/:id/download', downloadExport);
router.post('/:id/cancel', cancelExportRequest);
router.delete('/:id', deleteExport);

export default router;
