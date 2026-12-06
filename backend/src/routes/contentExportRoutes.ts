import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { contentExportLimiter, editorLimiter } from '../middleware/rateLimit';
import { downloadLink, downloadPart, getContentExports, startContentExport } from '../controllers/contentExportController';

/** "Download all my content" (/api/content-exports): Settings > Privacy & data (services/contentExport/). */
const router = express.Router();
router.use(protect, fullAccountOnly, editorLimiter);

router.get('/', getContentExports);
router.post('/', contentExportLimiter, startContentExport);
router.get('/:id/parts/:n', downloadPart);
router.get('/:id/links/:n', downloadLink);

export default router;
