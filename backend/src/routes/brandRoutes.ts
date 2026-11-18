import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { createBrand, deleteBrand, listBrands, updateBrand } from '../controllers/brandController';
import { fullAccountOnly } from '../middleware/fullAccountOnly';

const router = Router();
router.get('/', protect, listBrands);
router.post('/', protect, fullAccountOnly, createBrand);
router.put('/:id', protect, updateBrand);
router.delete('/:id', protect, deleteBrand);
export default router;
