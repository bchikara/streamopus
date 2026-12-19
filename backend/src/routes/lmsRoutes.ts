import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { fullAccountOnly } from '../middleware/fullAccountOnly';
import { editorLimiter } from '../middleware/rateLimit';
import { lmsPackageLimiter, lmsStreamLimiter } from '../middleware/lmsLimits';
import {
  createLmsPackage, deleteLmsPackage, downloadLmsPackage, getLmsOptions, listLmsPackages, revokeLmsPackage, streamLmsVideo,
} from '../controllers/lmsController';

/** Export for LMS (/api/lms, services/lms/): SCORM packages of an edit's export or a webinar replay. */
const router = express.Router();

// Public: the player inside a learner's LMS plays a streamed package's video from here.
router.get('/stream/:token', lmsStreamLimiter, streamLmsVideo);

router.use(protect, fullAccountOnly, editorLimiter);
router.get('/options', getLmsOptions);
router.get('/packages', listLmsPackages);
router.post('/packages', lmsPackageLimiter, createLmsPackage);
router.get('/packages/:id/download', downloadLmsPackage);
router.post('/packages/:id/revoke', revokeLmsPackage);
router.delete('/packages/:id', deleteLmsPackage);

export default router;
