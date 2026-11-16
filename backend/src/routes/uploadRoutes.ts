import express, { Router } from 'express';
import { uploadController } from '../controllers/uploadController';
import { upload } from '../services/uploadService';
import { protect } from '../middleware/authMiddleware';
import { listInFlight } from '../controllers/inFlightController';
import { heavyWorkLimiter } from '../middleware/rateLimit';
import { discardRejectedFiles } from '../middleware/discardRejectedFiles';

const router = Router();

/**
 * Upload Routes
 * All routes require authentication
 */

// Health check (no auth required)
router.get('/health', uploadController.health.bind(uploadController));

// Takes still uploading in the caller's shows, per person (home "safe" status)
router.get('/in-flight', protect, listInFlight);

// Upload single file (requires auth)
router.post(
  '/',
  protect,
  heavyWorkLimiter,
  discardRejectedFiles,
  upload.single('file'),
  uploadController.uploadFile.bind(uploadController)
);

// Upload multiple files (requires auth)
router.post(
  '/multiple',
  protect,
  heavyWorkLimiter,
  discardRejectedFiles,
  upload.array('files', 10), // Max 10 files at once
  uploadController.uploadMultipleFiles.bind(uploadController)
);

// Delete file (requires auth)
router.delete(
  '/:trackId',
  protect,
  uploadController.deleteFile.bind(uploadController)
);

// Get file info (requires auth)
router.get(
  '/:trackId/info',
  protect,
  uploadController.getFileInfo.bind(uploadController)
);

// Download track (requires auth)
router.get(
  '/download/:trackId',
  protect,
  uploadController.downloadTrack.bind(uploadController)
);

// POST /api/upload/speed-test — the green room's upload check: the body is timed by the client and dropped here.
router.post('/speed-test', protect, express.raw({ type: '*/*', limit: '4mb' }), (req, res) => {
  res.json({ success: true, bytes: Buffer.isBuffer(req.body) ? req.body.length : 0 });
});

export default router;
