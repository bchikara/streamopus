import express from 'express';
import { listPresence } from '../controllers/presenceController';
import { protect } from '../middleware/authMiddleware';
import {
  createSession,
  getSessions,
  getSession,
  updateSession,
  deleteSession,
  getSessionScript,
  updateSessionScript,
  joinByToken,
} from '../controllers/sessionController';

const router = express.Router();

// PUBLIC — resolve a share/join link (no auth). Declared before the protected
// '/:id' routes so 'join' isn't captured as a session id.
router.get('/join/:token', joinByToken);
// Who is in the caller's sessions right now (live sockets only). Before '/:id'.
router.get('/presence', protect, listPresence);

router.post('/', protect, createSession);
router.get('/', protect, getSessions);
router.get('/:id', protect, getSession);
router.put('/:id', protect, updateSession);
router.delete('/:id', protect, deleteSession);
router.get('/:id/script', protect, getSessionScript);
router.put('/:id/script', protect, updateSessionScript);

export default router;
