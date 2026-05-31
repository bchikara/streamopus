import { Request, Response } from 'express';
import { getVoiceOptions, getVoiceOptionsByGender, generateAIVoice, generateVoicePreview } from '../services/aiVoiceService';
import { logger } from '../utils/logger';

export const listVoices = async (_req: Request, res: Response): Promise<void> => {
  try {
    const voices = getVoiceOptions();
    res.status(200).json({ success: true, voices });
  } catch (error: unknown) {
    logger.error('listVoices error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to fetch voices' });
  }
};

export const listVoicesByGender = async (req: Request, res: Response): Promise<void> => {
  try {
    const gender = req.query.gender as 'male' | 'female' | 'neutral';
    if (!['male', 'female', 'neutral'].includes(gender)) {
      res.status(400).json({ success: false, message: 'Invalid gender. Use male, female, or neutral.' });
      return;
    }
    const voices = getVoiceOptionsByGender(gender);
    res.status(200).json({ success: true, voices });
  } catch (error: unknown) {
    logger.error('listVoicesByGender error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to fetch voices' });
  }
};

export const generateVoice = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await generateAIVoice(req.body);
    res.status(result.success ? 200 : 500).json(result);
  } catch (error: unknown) {
    logger.error('generateVoice error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to generate voice' });
  }
};

export const previewVoice = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id: voiceId } = req.params;
    const result = await generateVoicePreview(voiceId);
    res.status(result.success ? 200 : 500).json(result);
  } catch (error: unknown) {
    logger.error('previewVoice error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to generate voice preview' });
  }
};
