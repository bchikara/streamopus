import express from 'express';
import { protect } from '../middleware/authMiddleware';
import {
  createSession,
  getSessions,
  getSession,
  updateSession,
  deleteSession,
  getSessionScript,
  updateSessionScript,
} from '../controllers/sessionController';

const router = express.Router();

router.post('/', protect, createSession);
router.get('/', protect, getSessions);
router.get('/:id', protect, getSession);
router.put('/:id', protect, updateSession);
router.delete('/:id', protect, deleteSession);
router.get('/:id/script', protect, getSessionScript);
router.put('/:id/script', protect, updateSessionScript);

export default router;
