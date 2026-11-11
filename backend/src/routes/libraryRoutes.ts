import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { getLibraryItem, listLibrary } from '../controllers/libraryController';

const router = express.Router();

router.get('/', protect, listLibrary);
router.get('/:key', protect, getLibraryItem);

export default router;
