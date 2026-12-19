import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { getLibraryItem, listLibrary } from '../controllers/libraryController';
import { moveLibraryItem } from '../controllers/libraryMoveController';

const router = express.Router();

router.get('/', protect, listLibrary);
router.get('/:key', protect, getLibraryItem);
router.post('/:key/move', protect, moveLibraryItem);

export default router;
