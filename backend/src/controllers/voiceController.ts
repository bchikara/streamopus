import { Request, Response } from 'express';
import { getVoiceOptionsByGender, generateAIVoice, generateVoicePreview } from '../services/aiVoiceService';
import { logger } from '../utils/logger';
import type { GenerateVoiceInput } from '../types/services';
import { SPEECH_UNAVAILABLE, ttsAvailable } from '../services/speechServices';
import { comingSoon } from '../utils/comingSoon';
import { voicesWithLanguages } from '../services/languages';
import { canonicalLanguage } from '../utils/languages/catalog';

export const listVoices = async (_req: Request, res: Response): Promise<void> => {
  try {
    // Each voice with the languages it speaks (services/languages.ts), so the dub picker offers only those.
    const voices = await voicesWithLanguages();
    // `available`: the speech service answers; when it does not, screens say AI voices are not set up.
    res.status(200).json({ success: true, voices, available: await ttsAvailable() });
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
    // One script's worth of text per request: each call runs a speech model.
    const text = (req.body as { text?: unknown })?.text;
    if (typeof text !== 'string' || !text.trim() || text.length > 20_000) {
      res.status(400).json({ success: false, message: 'Text must be between 1 and 20,000 characters' });
      return;
    }
    if (!(await ttsAvailable())) {
      res.status(503).json({ success: false, code: SPEECH_UNAVAILABLE, message: comingSoon('AI voices', true) });
      return;
    }
    const body = req.body as GenerateVoiceInput;
    // A language is optional (English voices default to English); one the voice cannot speak is refused, never read in an accent.
    const language = body.language === undefined ? undefined : canonicalLanguage(body.language);
    if (body.language !== undefined) {
      const voice = (await voicesWithLanguages()).find((v) => v.id === body.voiceId);
      if (!language || !voice?.languages.includes(language)) {
        res.status(400).json({ success: false, code: 'language', message: 'That voice does not speak this language. Pick another voice.' });
        return;
      }
    }
    const result = await generateAIVoice({ text, voiceId: String(body.voiceId), projectId: String(body.projectId ?? ''), ...(typeof body.speed === 'number' ? { speed: body.speed } : {}), ...(language ? { language } : {}), ownerId: req.user?.userId ? String(req.user.userId) : undefined });
    res.status(result.success ? 200 : 500).json(result);
  } catch (error: unknown) {
    logger.error('generateVoice error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to generate voice' });
  }
};

export const previewVoice = async (req: Request, res: Response): Promise<void> => {
  try {
    const { id: voiceId } = req.params;
    if (!(await ttsAvailable())) {
      res.status(503).json({ success: false, code: SPEECH_UNAVAILABLE, message: comingSoon('AI voices', true) });
      return;
    }
    const result = await generateVoicePreview(voiceId);
    res.status(result.success ? 200 : 500).json(result);
  } catch (error: unknown) {
    logger.error('previewVoice error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to generate voice preview' });
  }
};
