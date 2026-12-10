import { logger } from '../utils/logger';
import { translator, usable } from './aiProviders';
import { providerCode } from '../utils/languages/providerLanguages';

/**
 * Translation through the configured provider (services/aiProviders/: DeepL,
 * Google Cloud Translation, or the local dev service). Throws NotSetUpError
 * when none is set up and ProviderError when the provider fails; it never
 * hands back the original text as if it were a translation.
 */
export class TranslationService {
  static checkHealth(): Promise<boolean> {
    return usable('translate');
  }

  static async translateText(text: string, targetLang: string, sourceLang = 'en'): Promise<string> {
    const provider = translator();
    try {
      return await provider.translate(text, providerCode('translate', provider.id, targetLang), providerCode('translate', provider.id, sourceLang));
    } catch (error) {
      logger.error('Translation failed', { provider: provider.id, error: (error as Error).message, targetLang });
      throw error;
    }
  }

  static async translateBatch(texts: string[], targetLang: string): Promise<string[]> {
    const out: string[] = [];
    for (const text of texts) out.push(await this.translateText(text, targetLang));
    return out;
  }
}
