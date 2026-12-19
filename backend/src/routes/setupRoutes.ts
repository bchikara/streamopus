import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { sceneAssetLimiter } from '../middleware/rateLimit';
import { setupAssetReadLimiter } from '../middleware/publicPageLimits';
import { createSetup, deleteSetup, listSetups, makeDefault, duplicateSetup, updateSetup, useSetup } from '../controllers/setupController';
import { assetUpload, serveSetupAsset, slidesUpload, uploadSetupAsset, uploadSlides } from '../controllers/setupAssetController';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { requireActive } from '../middleware/planGate';
import { PAYER } from '../services/billing/payers';
import { forModels } from '../middleware/forModels';
import { createOverlay, deleteOverlay, getOverlayLink } from '../controllers/overlayController';
import { putSetupLook } from '../controllers/packLookController';
import { previewStreamPresets } from '../controllers/streamPresetController';

const router = express.Router();

// Layer media: upload needs an account; serving is public (unguessable names) so the stream renderer can load it.
// A 3D model (want=model) also needs a full account that is not read-only (security review 2026-12-19, services/modelAssets.ts).
router.post('/assets', protect, sceneAssetLimiter, assetUpload, forModels(fullAccountOnly), forModels(requireActive('upload', PAYER.self)), uploadSetupAsset);
router.post('/assets/slides', protect, sceneAssetLimiter, slidesUpload, uploadSlides);
router.get('/assets/:file', setupAssetReadLimiter, serveSetupAsset);
// Stream presets: the settings each destination would get, and why it gets less (stream-platform-presets).
router.post('/presets/preview', protect, previewStreamPresets);
router.get('/', protect, listSetups);
router.post('/', protect, fullAccountOnly, createSetup);
router.put('/:id', protect, updateSetup);
// Restyle with a show pack, palette, fonts or words (docs/THEME_PACKS.md); only pack-owned parts change.
router.put('/:id/look', protect, putSetupLook);
router.delete('/:id', protect, deleteSetup);
router.post('/:id/default', protect, makeDefault);
router.post('/:id/duplicate', protect, fullAccountOnly, duplicateSetup);
router.post('/:id/use', protect, useSetup);
// Overlay link (OBS browser source): see it, make or regenerate it, turn it off.
router.get('/:id/overlay', protect, getOverlayLink);
router.post('/:id/overlay', protect, createOverlay);
router.delete('/:id/overlay', protect, deleteOverlay);

export default router;
