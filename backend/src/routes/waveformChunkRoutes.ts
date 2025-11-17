import express from 'express';
import { WaveformChunk } from '../models/WaveformChunk';
import { protect } from '../middleware/authMiddleware';

const router = express.Router();

/**
 * POST /api/waveform-chunks/upload
 *
 * Upload a waveform chunk during recording
 *
 * Body:
 * - tempRecordingId: string (required)
 * - sourceId: string (required) - unique identifier for source (e.g., 'audio-1', 'camera-1')
 * - sourceType: 'camera' | 'screen' | 'mic' | 'system-audio' | 'hdmi' | 'browser'
 * - sourceName: string
 * - chunkIndex: number
 * - samples: number[]
 * - timestamp: number
 */
router.post('/upload', protect, async (req, res) => {
  try {
    const { tempRecordingId, sourceId, sourceType, sourceName, chunkIndex, samples, timestamp } = req.body;

    // Validate required fields
    if (!tempRecordingId || !sourceId || !sourceType || chunkIndex === undefined || !samples || !timestamp) {
      return res.status(400).json({
        success: false,
        error: 'Missing required fields: tempRecordingId, sourceId, sourceType, chunkIndex, samples, timestamp',
      });
    }

    // Validate sourceType (must match Chunk model enum)
    const validSourceTypes = ['camera', 'screen', 'mic', 'system-audio', 'hdmi', 'browser'];
    if (!validSourceTypes.includes(sourceType)) {
      return res.status(400).json({
        success: false,
        error: `Invalid sourceType. Must be one of: ${validSourceTypes.join(', ')}`,
      });
    }

    // Validate samples array
    if (!Array.isArray(samples) || samples.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'Samples must be a non-empty array of numbers',
      });
    }

    // Create waveform chunk
    const chunk = new WaveformChunk({
      tempRecordingId,
      sourceId,
      sourceType,
      sourceName: sourceName || '', // Optional, user-friendly name
      chunkIndex,
      samples,
      timestamp,
    });

    await chunk.save();

    console.log(`✅ [WaveformChunk] Uploaded chunk ${chunkIndex} for recording ${tempRecordingId} (sourceId: ${sourceId}, ${sourceType}: ${sourceName}), ${samples.length} samples`);

    res.json({
      success: true,
      chunkId: chunk._id,
      samplesCount: samples.length,
    });
  } catch (error: any) {
    console.error('❌ [WaveformChunk] Upload error:', error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * GET /api/waveform-chunks/:recordingId
 *
 * Get all waveform chunks for a recording (for debugging)
 */
router.get('/:recordingId', protect, async (req, res) => {
  try {
    const { recordingId } = req.params;

    const chunks = await WaveformChunk.find({ recordingId }).sort({ sourceType: 1, chunkIndex: 1 });

    // Group by sourceType
    const grouped = chunks.reduce((acc: any, chunk) => {
      if (!acc[chunk.sourceType]) {
        acc[chunk.sourceType] = [];
      }
      acc[chunk.sourceType].push({
        chunkIndex: chunk.chunkIndex,
        samplesCount: chunk.samples.length,
        timestamp: chunk.timestamp,
      });
      return acc;
    }, {});

    res.json({
      success: true,
      recordingId,
      totalChunks: chunks.length,
      bySource: grouped,
    });
  } catch (error: any) {
    console.error('❌ [WaveformChunk] Get chunks error:', error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

/**
 * DELETE /api/waveform-chunks/:recordingId
 *
 * Delete all waveform chunks for a recording (cleanup after finalization)
 */
router.delete('/:recordingId', protect, async (req, res) => {
  try {
    const { recordingId } = req.params;

    const result = await WaveformChunk.deleteMany({ recordingId });

    console.log(`🗑️ [WaveformChunk] Deleted ${result.deletedCount} chunks for recording ${recordingId}`);

    res.json({
      success: true,
      deletedCount: result.deletedCount,
    });
  } catch (error: any) {
    console.error('❌ [WaveformChunk] Delete chunks error:', error);
    res.status(500).json({
      success: false,
      error: error.message,
    });
  }
});

export default router;
