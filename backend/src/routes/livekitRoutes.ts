import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { generateToken, startEgress, stopEgress, updateEgress, listEgress } from '../controllers/livekitController';

import { startTestStream, stopTestStream, testStreamAvailable } from '../controllers/testStreamController';
import { heavyWorkLimiter } from '../middleware/rateLimit';
const router = Router();

router.post('/token', protect, generateToken);
router.post('/egress/start', protect, heavyWorkLimiter, startEgress);
router.post('/egress/stop', protect, stopEgress);
router.post('/egress/update', protect, updateEgress);
router.get('/egress/list', protect, listEgress);
router.get('/egress/test', protect, testStreamAvailable);
router.post('/egress/test', protect, heavyWorkLimiter, startTestStream);
router.post('/egress/test/stop', protect, stopTestStream);

export default router;
