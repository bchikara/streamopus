import express, { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { uploadController } from '../controllers/uploadController';
import { upload, DIRECT_UPLOAD_MAX_BYTES } from '../services/uploadService';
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

/** Multer's own refusals (too large, more than one file) as plain answers. */
function oneFile(req: Request, res: Response, next: NextFunction): void {
  upload.single('file')(req, res, (error: unknown) => {
    if (!error) { next(); return; }
    const message = error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE'
      ? `Files over ${Math.round(DIRECT_UPLOAD_MAX_BYTES / 1024 ** 2)} MB go up in parts. Add it from the Library.`
      : 'Add one file at a time.';
    res.status(error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: message, message });
  });
}

// Add one file to a show (requires auth). Larger files use /api/uploads/multipart; both end in services/uploadRecordingService.ts.
router.post(
  '/',
  protect,
  heavyWorkLimiter,
  discardRejectedFiles,
  oneFile,
  uploadController.uploadFile.bind(uploadController)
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
