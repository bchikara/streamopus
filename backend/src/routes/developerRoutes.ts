import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { developerLimiter } from '../middleware/rateLimit';
import {
  deleteKey, deleteWebhook, getDeliveries, getKeys, getWebhooks, patchWebhook, postKey, postRollKey, postRollSecret, postTest, postWebhook,
} from '../controllers/developerController';

/** Settings > Developer: API keys and webhook endpoints (controllers/developerController.ts). Full accounts only (no guests). */
const router = Router();

router.use(protect, fullAccountOnly);
router.get('/keys', getKeys);
router.post('/keys', developerLimiter, postKey);
router.delete('/keys/:id', developerLimiter, deleteKey);
router.post('/keys/:id/roll', developerLimiter, postRollKey);
router.get('/webhooks', getWebhooks);
router.post('/webhooks', developerLimiter, postWebhook);
router.patch('/webhooks/:id', developerLimiter, patchWebhook);
router.delete('/webhooks/:id', developerLimiter, deleteWebhook);
router.post('/webhooks/:id/roll-secret', developerLimiter, postRollSecret);
router.post('/webhooks/:id/test', developerLimiter, postTest);
router.get('/webhooks/:id/deliveries', getDeliveries);

export default router;
