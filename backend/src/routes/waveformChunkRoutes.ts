import express from 'express';
import { protect } from '../middleware/authMiddleware';
import { uploadWaveformChunk, getWaveformChunks, deleteWaveformChunks } from '../controllers/waveformChunkController';

const router = express.Router();

router.post('/upload', protect, uploadWaveformChunk);
router.get('/:recordingId', protect, getWaveformChunks);
router.delete('/:recordingId', protect, deleteWaveformChunks);

export default router;
