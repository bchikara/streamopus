import axios from 'axios';
import { logger } from '../utils/logger';

export class TranslationService {
  private static readonly API_URL = process.env.TRANSLATION_SERVICE_URL || 'http://localhost:5003/translate';
  private static readonly HEALTH_URL = process.env.TRANSLATION_HEALTH_URL || 'http://localhost:5003/health';

  static async checkHealth(): Promise<boolean> {
    try {
      const response = await axios.get(this.HEALTH_URL, { timeout: 5000 });
      return response.status === 200;
    } catch {
      return false;
    }
  }

  static async translateText(text: string, targetLang: string, sourceLang = 'en'): Promise<string> {
    try {
      const isHealthy = await this.checkHealth();
      if (!isHealthy) {
        logger.error(`Translation service unavailable at ${this.HEALTH_URL}`);
        return text;
      }

      const response = await axios.post(
        this.API_URL,
        { text, targetLanguage: targetLang, sourceLanguage: sourceLang },
        { timeout: 60000, headers: { 'Content-Type': 'application/json' } }
      );

      if (response.data?.translatedText) {
        return response.data.translatedText;
      }

      throw new Error('Invalid response from translation service');
    } catch (error) {
      logger.error('Translation failed', { error: (error as Error).message, targetLang });
      return text;
    }
  }

  static async translateBatch(texts: string[], targetLang: string): Promise<string[]> {
    return Promise.all(texts.map(text => this.translateText(text, targetLang)));
  }
}
