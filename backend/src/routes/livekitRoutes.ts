import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { generateToken, startEgress, stopEgress, updateEgress, listEgress } from '../controllers/livekitController';

const router = Router();

router.post('/token', protect, generateToken);
router.post('/egress/start', protect, startEgress);
router.post('/egress/stop', protect, stopEgress);
router.post('/egress/update', protect, updateEgress);
router.get('/egress/list', protect, listEgress);

export default router;
