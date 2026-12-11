import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter } from '../middleware/rateLimit';
import { deleteDocVersion, listDocVersions, nameCurrentVersion, renameDocVersion, restoreDocVersion } from '../controllers/docVersionController';

/** /api/versions/:kind/:id — version history of setups, posts and webinar pages (controllers/docVersionController.ts). */
const router = Router();
router.use(protect, editorLimiter);
router.get('/:kind/:id', listDocVersions);
router.post('/:kind/:id', nameCurrentVersion);
router.patch('/:kind/:id/:vid', renameDocVersion);
router.delete('/:kind/:id/:vid', deleteDocVersion);
router.post('/:kind/:id/:vid/restore', restoreDocVersion);
export default router;
