import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { inviteLimiter } from '../middleware/rateLimit';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { getSeries, getSeriesIcs, listSeries, postCancel, postSeries, putFollowing } from '../controllers/seriesController';

/** Repeating bookings (controllers/seriesController.ts). Writes that email people share the invite limit. */
const router = express.Router();

router.get('/', protect, listSeries);
router.post('/', protect, fullAccountOnly, inviteLimiter, postSeries);
router.get('/:id', protect, getSeries);
router.get('/:id/ics', protect, getSeriesIcs);
router.put('/:id/following', protect, fullAccountOnly, inviteLimiter, putFollowing);
router.post('/:id/cancel', protect, inviteLimiter, postCancel);

export default router;
