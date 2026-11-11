import { Router } from 'express';
import { uploadController } from '../controllers/uploadController';
import { chunkUploadController } from '../controllers/chunkUploadController';
import { upload, chunkUpload } from '../services/uploadService';
import { protect } from '../middleware/authMiddleware';
import { listInFlight } from '../controllers/inFlightController';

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
  upload.single('file'),
  uploadController.uploadFile.bind(uploadController)
);

// Upload multiple files (requires auth)
router.post(
  '/multiple',
  protect,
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

router.post(
  '/chunk',
  protect,
  chunkUpload.single('file'),
  chunkUploadController.uploadChunk.bind(chunkUploadController)
);

export default router;
