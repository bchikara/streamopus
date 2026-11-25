import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter } from '../middleware/rateLimit';
import { cancelExportRequest, deleteExport, downloadExport, downloadExportChapters, getExport } from '../controllers/editExportController';

const router = express.Router();

router.use(protect, editorLimiter);
router.get('/:id', getExport);
router.get('/:id/download', downloadExport);
// GET /api/exports/:id/chapters.json — the file's chapters as Podcasting 2.0 JSON (application/json+chapters)
router.get('/:id/chapters.json', downloadExportChapters);
router.post('/:id/cancel', cancelExportRequest);
router.delete('/:id', deleteExport);

export default router;
