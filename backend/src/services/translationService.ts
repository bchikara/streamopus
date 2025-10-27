import axios from 'axios';

/**
 * Translation Service using local Argos Translate Python service
 * Completely free, offline-capable translation
 */
export class TranslationService {
  // Using local Argos Translate service - Free, unlimited, offline
  private static readonly API_URL = 'http://localhost:5003/translate';
  private static readonly HEALTH_URL = 'http://localhost:5003/health';

  /**
   * Check if translation service is healthy
   */
  static async checkHealth(): Promise<boolean> {
    try {
      const response = await axios.get(this.HEALTH_URL, { timeout: 5000 });
      return response.status === 200;
    } catch (error) {
      return false;
    }
  }

  /**
   * Translate text to target language using local Argos Translate service
   * @param text - Text to translate
   * @param targetLang - Target language code (e.g., 'es', 'fr', 'de')
   * @param sourceLang - Source language code (defaults to 'en')
   */
  static async translateText(
    text: string,
    targetLang: string,
    sourceLang: string = 'en'
  ): Promise<string> {
    try {
      console.log(`\n🌐 ========================================`);
      console.log(`   TRANSLATION SERVICE (Local Argos)`);
      console.log(`   Source: ${sourceLang}`);
      console.log(`   Target: ${targetLang}`);
      console.log(`   Text length: ${text.length} characters`);
      console.log(`========================================\n`);

      // Check if service is healthy
      const isHealthy = await this.checkHealth();
      if (!isHealthy) {
        console.error(`❌ Translation service is not running on ${this.HEALTH_URL}`);
        console.error(`   Please start the translation service: cd translation-service && ./start.sh`);
        console.log(`⚠️  Returning original text as fallback\n`);
        return text;
      }

      // Send translation request to local Python service
      const requestBody = {
        text,
        targetLanguage: targetLang,
        sourceLanguage: sourceLang,
      };

      console.log(`   📤 Sending request to ${this.API_URL}`);
      console.log(`   📤 Request body:`, JSON.stringify(requestBody).substring(0, 200));

      const response = await axios.post(
        this.API_URL,
        requestBody,
        {
          timeout: 60000, // 60 second timeout for large texts
          headers: {
            'Content-Type': 'application/json',
          },
        }
      );

      console.log(`   📥 Response status:`, response.status);

      if (response.data && response.data.translatedText) {
        console.log(`✅ Translation successful!`);
        console.log(`   Translated length: ${response.data.translatedText.length} characters\n`);
        return response.data.translatedText;
      }

      throw new Error('Invalid response from translation service');
    } catch (error: any) {
      console.error(`\n❌ Translation failed:`, error.message);

      if (error.code === 'ECONNREFUSED') {
        console.error(`   📛 Connection refused - Translation service is not running`);
        console.error(`   📛 Please start the service: cd translation-service && ./start.sh`);
      } else if (error.response) {
        console.error('   📛 Response status:', error.response.status);
        console.error('   📛 Response data:', JSON.stringify(error.response.data, null, 2));
      } else if (error.code) {
        console.error('   📛 Error code:', error.code);
      }

      console.log(`⚠️  Returning original text as fallback\n`);
      return text;
    }
  }

  /**
   * Translate multiple texts in batch
   * @param texts - Array of texts to translate
   * @param targetLang - Target language code
   */
  static async translateBatch(
    texts: string[],
    targetLang: string
  ): Promise<string[]> {
    const translations = await Promise.all(
      texts.map((text) => this.translateText(text, targetLang))
    );

    return translations;
  }
}
