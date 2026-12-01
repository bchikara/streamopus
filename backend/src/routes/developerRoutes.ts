import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { developerLimiter } from '../middleware/rateLimit';
import { requireSudo } from '../middleware/requireSudo';
import {
  deleteKey, deleteWebhook, getDeliveries, getKeys, getWebhooks, patchWebhook, postKey, postResend, postRollKey, postRollSecret, postTest, postWebhook,
} from '../controllers/developerController';

/**
 * Settings > Developer: API keys and webhook endpoints (controllers/developerController.ts). Full accounts only (no guests).
 * Every route that mints a secret (new or rolled key, new endpoint, rolled signing secret) needs sudo mode (middleware/requireSudo.ts).
 */
const router = Router();

router.use(protect, fullAccountOnly);
router.get('/keys', getKeys);
router.post('/keys', developerLimiter, requireSudo, postKey);
router.delete('/keys/:id', developerLimiter, deleteKey);
router.post('/keys/:id/roll', developerLimiter, requireSudo, postRollKey);
router.get('/webhooks', getWebhooks);
router.post('/webhooks', developerLimiter, requireSudo, postWebhook);
router.patch('/webhooks/:id', developerLimiter, patchWebhook);
router.delete('/webhooks/:id', developerLimiter, deleteWebhook);
router.post('/webhooks/:id/roll-secret', developerLimiter, requireSudo, postRollSecret);
router.post('/webhooks/:id/test', developerLimiter, postTest);
router.get('/webhooks/:id/deliveries', getDeliveries);
router.post('/webhooks/:id/deliveries/:deliveryId/resend', developerLimiter, postResend);

export default router;
