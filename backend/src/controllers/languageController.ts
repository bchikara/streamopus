import type { Request, Response } from 'express';
import { currentLanguageMenu } from '../services/languages';
import { logger } from '../utils/logger';

/** GET /api/languages: the lists every language picker shows. */
export async function getLanguages(_req: Request, res: Response): Promise<void> {
  try {
    res.json({ success: true, ...(await currentLanguageMenu()) });
  } catch (error) {
    logger.error('getLanguages failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load the languages' });
  }
}
