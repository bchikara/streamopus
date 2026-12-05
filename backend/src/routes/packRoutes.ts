import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { packBuildLimiter, packExportLimiter, packImportLimiter } from '../middleware/rateLimit';
import {
  blockPackHash, cancelImport, postBuild, getPackExport, getTakedowns, removeTakedown, confirmImport, getPacks, packUpload, postImport, removePack, setStatus, updateSetupToLatest, useImported,
} from '../controllers/packController';

/** Imported show packs, private to the current workspace (controllers/packController.ts). */
const router = Router();
router.get('/', protect, getPacks);
router.post('/import', protect, fullAccountOnly, packImportLimiter, packUpload, postImport);
router.post('/build', protect, fullAccountOnly, packBuildLimiter, postBuild);
router.post('/imports/:versionId/confirm', protect, fullAccountOnly, confirmImport);
router.delete('/imports/:versionId', protect, cancelImport);
router.post('/versions/:versionId/use', protect, useImported);
router.post('/block', protect, blockPackHash);
router.get('/takedowns', protect, getTakedowns);
router.delete('/takedowns/:id', protect, removeTakedown);
router.post('/:packId/disable', protect, setStatus(false));
router.post('/:packId/enable', protect, setStatus(true));
router.post('/:packId/update-setup', protect, updateSetupToLatest);
router.get('/:packId/export', protect, fullAccountOnly, packExportLimiter, getPackExport);
router.delete('/:packId', protect, removePack);
export default router;
