import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { sceneAssetLimiter } from '../middleware/rateLimit';
import { addBrandFont, brandFontUpload, createBrand, deleteBrand, listBrands, makeDefaultBrand, updateBrand } from '../controllers/brandController';
import { fullAccountOnly } from '../middleware/fullAccountOnly';

const router = Router();
router.get('/', protect, listBrands);
router.post('/', protect, fullAccountOnly, createBrand);
router.put('/:id', protect, updateBrand);
router.delete('/:id', protect, deleteBrand);
router.post('/:id/default', protect, makeDefaultBrand);
router.post('/:id/fonts', protect, fullAccountOnly, sceneAssetLimiter, brandFontUpload, addBrandFont);
export default router;
