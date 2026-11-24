import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { getNotifications, getNotificationSettings, putNotificationSettings, readNotifications } from '../controllers/notificationController';

const router = Router();

router.use(protect);
router.get('/', getNotifications);
router.post('/read', readNotifications);
router.get('/settings', getNotificationSettings);
router.put('/settings', putNotificationSettings);

export default router;
