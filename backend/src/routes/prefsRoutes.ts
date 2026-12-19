import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { prefsWriteLimiter } from '../middleware/prefsLimits';
import { getAutoResults, putAutoResults } from '../controllers/toolsController';
import { getShortcutPrefs, getWhatsNew, postWhatsNewDismiss, postWhatsNewSeen, putShortcutPrefs } from '../controllers/prefsController';

/** A person's keyboard shortcuts and automatic results (mounted at /api/prefs). */
export const prefsRouter = Router();
prefsRouter.use(protect);
prefsRouter.get('/shortcuts', getShortcutPrefs);
prefsRouter.put('/shortcuts/:set', prefsWriteLimiter, putShortcutPrefs);
// Automatic transcript and clips after an upload or a finished take (services/tools/autoResults.ts).
prefsRouter.get('/auto-results', getAutoResults);
prefsRouter.put('/auto-results', prefsWriteLimiter, putAutoResults);

/** The What's new panel (mounted at /api/whats-new). Staff write entries under /api/admin/whats-new. */
export const whatsNewRouter = Router();
whatsNewRouter.use(protect);
whatsNewRouter.get('/', getWhatsNew);
whatsNewRouter.post('/seen', prefsWriteLimiter, postWhatsNewSeen);
whatsNewRouter.post('/:id/dismiss', prefsWriteLimiter, postWhatsNewDismiss);
