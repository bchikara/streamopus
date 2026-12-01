import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { generateToken, startEgress, stopEgress, updateEgress, listEgress } from '../controllers/livekitController';

import { registerDestination } from '../controllers/liveTargetController';
import { startTestStream, stopTestStream, testStreamAvailable } from '../controllers/testStreamController';
import { egressHealthLimiter, heavyWorkLimiter } from '../middleware/rateLimit';
import { getStreamHealth, listStreamReports, reportRendererHealth, retryStreamDestination } from '../controllers/streamHealthController';
import { getLiveViewers, listViewerStats, pingTestViewer } from '../controllers/viewerController';
const router = Router();

router.post('/token', protect, generateToken);
router.post('/egress/start', protect, heavyWorkLimiter, startEgress);
router.post('/egress/stop', protect, stopEgress);
router.post('/egress/update', protect, updateEgress);
// A key typed into the Go live dialog: kept on the server, named by a handle (services/liveTargets.ts).
router.post('/destinations', protect, heavyWorkLimiter, registerDestination);
router.get('/egress/list', protect, listEgress);
router.get('/egress/test', protect, testStreamAvailable);
router.post('/egress/test', protect, heavyWorkLimiter, startTestStream);
router.post('/egress/test/stop', protect, stopTestStream);
// Stream health: the stream page signs its readings with its own egress token, not a user session.
router.post('/egress/health', egressHealthLimiter, reportRendererHealth);
router.get('/egress/health', protect, getStreamHealth);
router.post('/egress/retry', protect, heavyWorkLimiter, retryStreamDestination);
router.get('/stream-reports', protect, listStreamReports);
// Viewer numbers: the studio's live count, the session page's recap, the test player's ping.
router.get('/viewers', protect, getLiveViewers);
router.post('/viewers/test', protect, pingTestViewer);
router.get('/viewer-stats', protect, listViewerStats);

export default router;
