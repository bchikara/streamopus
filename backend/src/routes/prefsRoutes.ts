import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { prefsWriteLimiter } from '../middleware/prefsLimits';
import { getShortcutPrefs, getWhatsNew, postWhatsNewDismiss, postWhatsNewSeen, putShortcutPrefs } from '../controllers/prefsController';

/** A person's keyboard shortcuts (mounted at /api/prefs). */
export const prefsRouter = Router();
prefsRouter.use(protect);
prefsRouter.get('/shortcuts', getShortcutPrefs);
prefsRouter.put('/shortcuts/:set', prefsWriteLimiter, putShortcutPrefs);

/** The What's new panel (mounted at /api/whats-new). Staff write entries under /api/admin/whats-new. */
export const whatsNewRouter = Router();
whatsNewRouter.use(protect);
whatsNewRouter.get('/', getWhatsNew);
whatsNewRouter.post('/seen', prefsWriteLimiter, postWhatsNewSeen);
whatsNewRouter.post('/:id/dismiss', prefsWriteLimiter, postWhatsNewDismiss);
