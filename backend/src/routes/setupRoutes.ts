import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { heavyWorkLimiter } from '../middleware/rateLimit';
import { createSetup, deleteSetup, listSetups, makeDefault, duplicateSetup, updateSetup, useSetup } from '../controllers/setupController';
import { assetUpload, serveSetupAsset, uploadSetupAsset } from '../controllers/setupAssetController';

const router = express.Router();

// Layer media: upload needs an account; serving is public (unguessable names) so the stream renderer can load it.
router.post('/assets', protect, heavyWorkLimiter, assetUpload, uploadSetupAsset);
router.get('/assets/:file', serveSetupAsset);
router.get('/', protect, listSetups);
router.post('/', protect, createSetup);
router.put('/:id', protect, updateSetup);
router.delete('/:id', protect, deleteSetup);
router.post('/:id/default', protect, makeDefault);
router.post('/:id/duplicate', protect, duplicateSetup);
router.post('/:id/use', protect, useSetup);

export default router;
