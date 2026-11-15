import { Router } from 'express';
import multer from 'multer';
import { protect } from '../middleware/authMiddleware';
import { heavyWorkLimiter } from '../middleware/rateLimit';
import { listBackgrounds, uploadBackground, deleteBackground } from '../controllers/backgroundController';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype.startsWith('image/')) {
      cb(new Error('Only image files are allowed'));
      return;
    }
    cb(null, true);
  },
});

router.get('/', protect, listBackgrounds);
router.post('/', protect, heavyWorkLimiter, upload.single('file'), uploadBackground);
router.delete('/:id', protect, deleteBackground);

export default router;
