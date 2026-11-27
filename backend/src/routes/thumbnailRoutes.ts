import { Router } from 'express';
import { protect } from '../middleware/authMiddleware';
import { editorLimiter, heavyWorkLimiter, publicFileLimiter } from '../middleware/rateLimit';
import {
  applyThumbnail, downloadThumbnail, getThumbnailCandidates, getThumbnailFrame, getThumbnailInfo, previewThumbnail, serveThumbnailFile,
} from '../controllers/thumbnailController';

const router = Router();

// GET /api/thumbnails/file/:name — a cover made in the designer (random name, no sign-in, like other covers)
router.get('/file/:name', publicFileLimiter, serveThumbnailFile);

// GET /api/thumbnails/:kind/:id — kind: take | edit | export | episode | clip; what the designer starts from
router.get('/:kind/:id', protect, getThumbnailInfo);

// GET /api/thumbnails/:kind/:id/candidates — the six best frames (sharp, a face in view, well lit, still, not on a cut)
router.get('/:kind/:id/candidates', protect, heavyWorkLimiter, getThumbnailCandidates);

// GET /api/thumbnails/:kind/:id/frame?t= — one frame as a small JPEG (picker and scrubber)
router.get('/:kind/:id/frame', protect, editorLimiter, getThumbnailFrame);

// POST /api/thumbnails/:kind/:id/preview {design} — live preview JPEG; fit and contrast in X-Thumb-Info
router.post('/:kind/:id/preview', protect, editorLimiter, previewThumbnail);

// POST /api/thumbnails/:kind/:id/download {design, format: png|jpg} — the finished file, under 2 MB
router.post('/:kind/:id/download', protect, editorLimiter, downloadThumbnail);

// POST /api/thumbnails/:kind/:id/apply {design} — set it as the cover (an episode's is also written into its file)
router.post('/:kind/:id/apply', protect, heavyWorkLimiter, applyThumbnail);

export default router;
