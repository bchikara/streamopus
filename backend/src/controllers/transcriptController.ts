import { Request, Response } from 'express';
import mongoose from 'mongoose';
import { Transcript, ITranslation } from '../models/Transcript';
import { Recording } from '../models/Project';
import { logger } from '../utils/logger';
import { actionFor, canInProject } from '../services/workspaceAccess';

export const saveTranslation = async (req: Request, res: Response): Promise<void> => {
  try {
    // The recording comes from the URL and must sit in one of the caller's shows.
    const recordingId = req.params.id;
    const { targetLanguage, translatedText } = req.body as { targetLanguage?: unknown; translatedText?: unknown };
    if (typeof targetLanguage !== 'string' || targetLanguage.length > 20 || typeof translatedText !== 'string' || translatedText.length > 500_000) {
      res.status(400).json({ success: false, message: 'Language and text are required' });
      return;
    }
    const recording = mongoose.Types.ObjectId.isValid(recordingId) ? await Recording.findById(recordingId).select('projectId') : null;
    const owned = recording && (await canInProject(String(req.user?.userId), recording.projectId, actionFor(req)));

    const transcript = owned ? await Transcript.findOne({ recordingId }) : null;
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
