import { Request, Response } from 'express';
import { Transcript, ITranslation } from '../models/Transcript';
import { logger } from '../utils/logger';

export const saveTranslation = async (req: Request, res: Response): Promise<void> => {
  try {
    const { recordingId, targetLanguage, translatedText } = req.body;

    const transcript = await Transcript.findOne({ recordingId });
    if (!transcript) {
      res.status(404).json({ success: false, message: 'Transcript not found' });
      return;
    }

    const existingIndex = transcript.translations.findIndex((t: ITranslation) => t.language === targetLanguage);
    if (existingIndex >= 0) {
      transcript.translations[existingIndex] = {
        language: targetLanguage,
        fullText: translatedText,
        translatedAt: new Date(),
      };
    } else {
      transcript.translations.push({
        language: targetLanguage,
        fullText: translatedText,
        translatedAt: new Date(),
      });
    }

    await transcript.save();

    res.status(200).json({ success: true, message: 'Translation saved successfully', transcript });
  } catch (error: unknown) {
    logger.error('saveTranslation error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to save translation' });
  }
};
