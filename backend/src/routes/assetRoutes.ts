import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter, heavyWorkLimiter, sceneAssetLimiter } from '../middleware/rateLimit';
import { addFolder, assetUsage, listAssets, removeAsset, removeFolder, updateAsset, updateFolder, uploadAsset, useAsset } from '../controllers/assetController';
import { assetUpload } from '../controllers/setupAssetController';

/** The asset library (controllers/assetController.ts). Folder routes come before '/:id'. */
const router = express.Router();

router.use(protect);
router.get('/', editorLimiter, listAssets);
router.post('/', sceneAssetLimiter, assetUpload, uploadAsset);
router.post('/folders', editorLimiter, addFolder);
router.patch('/folders/:id', editorLimiter, updateFolder);
router.delete('/folders/:id', editorLimiter, removeFolder);
router.get('/:id/usage', editorLimiter, assetUsage);
router.patch('/:id', editorLimiter, updateAsset);
router.delete('/:id', editorLimiter, removeAsset);
router.post('/:id/use', heavyWorkLimiter, useAsset);

export default router;
