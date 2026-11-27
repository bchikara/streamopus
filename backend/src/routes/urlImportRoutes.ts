import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { urlImportLimiter } from '../middleware/rateLimit';
import { cancelUrlImport, startUrlImport, urlImportStatus } from '../controllers/urlImportController';
import { cloudImportConfig, startCloudImport } from '../controllers/cloudImportController';

/** Add recordings > From a link, From Google Drive, From Dropbox (services/urlImport/). */
const router = Router();

router.post('/url', protect, urlImportLimiter, startUrlImport);
router.get('/url/:id', protect, urlImportStatus);
router.post('/url/:id/cancel', protect, cancelUrlImport);
router.get('/cloud', protect, cloudImportConfig);
router.post('/cloud', protect, urlImportLimiter, startCloudImport);

export default router;
