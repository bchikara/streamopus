import { Router } from 'express';
import { receiveTranscriptionProgress } from '../controllers/transcriptionController';

const router = Router();

router.post('/progress', receiveTranscriptionProgress);

export default router;
