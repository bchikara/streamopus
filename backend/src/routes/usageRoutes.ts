import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { getUsage } from '../controllers/usageController';

const router = Router();

router.get('/', protect, getUsage);

export default router;
