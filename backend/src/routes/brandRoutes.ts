import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { createBrand, deleteBrand, listBrands, updateBrand } from '../controllers/brandController';

const router = Router();
router.get('/', protect, listBrands);
router.post('/', protect, createBrand);
router.put('/:id', protect, updateBrand);
router.delete('/:id', protect, deleteBrand);
export default router;
