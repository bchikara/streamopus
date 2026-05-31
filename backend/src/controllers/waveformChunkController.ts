import { Request, Response } from 'express';
import { WaveformChunk } from '../models/WaveformChunk';
import { logger } from '../utils/logger';

export const uploadWaveformChunk = async (req: Request, res: Response): Promise<void> => {
  try {
    const { tempRecordingId, sourceId, sourceType, sourceName, chunkIndex, samples, timestamp } = req.body;

    if (!tempRecordingId || !sourceId || !sourceType || chunkIndex === undefined || !samples || !timestamp) {
      res.status(400).json({
        success: false,
        error: 'Missing required fields: tempRecordingId, sourceId, sourceType, chunkIndex, samples, timestamp',
      });
      return;
    }

    const validSourceTypes = ['camera', 'screen', 'mic', 'system-audio', 'hdmi', 'browser'];
    if (!validSourceTypes.includes(sourceType)) {
      res.status(400).json({
        success: false,
        error: `Invalid sourceType. Must be one of: ${validSourceTypes.join(', ')}`,
      });
      return;
    }

    if (!Array.isArray(samples) || samples.length === 0) {
      res.status(400).json({ success: false, error: 'Samples must be a non-empty array of numbers' });
      return;
    }

    const chunk = new WaveformChunk({
      tempRecordingId, sourceId, sourceType,
      sourceName: sourceName || '',
      chunkIndex, samples, timestamp,
    });

    await chunk.save();
    logger.debug('Waveform chunk uploaded', { tempRecordingId, sourceId, sourceType, chunkIndex, samples: samples.length });

    res.json({ success: true, chunkId: chunk._id, samplesCount: samples.length });
  } catch (error: unknown) {
    logger.error('Waveform chunk upload error', error as Error);
    res.status(500).json({ success: false, error: error instanceof Error ? error.message : String(error) });
  }
};

export const getWaveformChunks = async (req: Request, res: Response): Promise<void> => {
  try {
    const { recordingId } = req.params;
    const chunks = await WaveformChunk.find({ recordingId }).sort({ sourceType: 1, chunkIndex: 1 });

    type WaveformChunkSummary = { chunkIndex: number; samplesCount: number; timestamp: number };
    const grouped = chunks.reduce((acc: Record<string, WaveformChunkSummary[]>, chunk) => {
      if (!acc[chunk.sourceType]) acc[chunk.sourceType] = [];
      acc[chunk.sourceType].push({
        chunkIndex: chunk.chunkIndex,
        samplesCount: chunk.samples.length,
        timestamp: chunk.timestamp,
      });
      return acc;
    }, {});

    res.json({ success: true, recordingId, totalChunks: chunks.length, bySource: grouped });
  } catch (error: unknown) {
    logger.error('Waveform chunk fetch error', error as Error);
    res.status(500).json({ success: false, error: error instanceof Error ? error.message : String(error) });
  }
};

export const deleteWaveformChunks = async (req: Request, res: Response): Promise<void> => {
  try {
    const { recordingId } = req.params;
    const result = await WaveformChunk.deleteMany({ recordingId });
    logger.debug('Waveform chunks deleted', { recordingId, deletedCount: result.deletedCount });
    res.json({ success: true, deletedCount: result.deletedCount });
  } catch (error: unknown) {
    logger.error('Waveform chunk delete error', error as Error);
    res.status(500).json({ success: false, error: error instanceof Error ? error.message : String(error) });
  }
};
