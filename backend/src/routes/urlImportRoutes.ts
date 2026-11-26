import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { urlImportLimiter } from '../middleware/rateLimit';
import { startUrlImport, urlImportStatus } from '../controllers/urlImportController';

/** Add recordings > From a link (services/urlImport/). */
const router = Router();

router.post('/url', protect, urlImportLimiter, startUrlImport);
router.get('/url/:id', protect, urlImportStatus);

export default router;
