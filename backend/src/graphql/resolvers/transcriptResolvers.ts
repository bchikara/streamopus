import { Transcript } from '../../models/Transcript';
import { Recording } from '../../models/Project';
import { TranslationService } from '../../services/translationService';

export const transcriptResolvers = {
  Query: {
    /**
     * Get transcript by recordingId
     */
    transcript: async (_: any, { recordingId }: { recordingId: string }) => {
      try {
        const transcript = await Transcript.findOne({ recordingId });

        if (!transcript) {
          return null;
        }

        return transcript;
      } catch (error) {
        console.error('Error fetching transcript:', error);
        throw new Error('Failed to fetch transcript');
      }
    },
  },

  Mutation: {
    /**
     * Save a translation to the transcript
     */
    saveTranslation: async (
      _: any,
      {
        input,
      }: {
        input: {
          recordingId: string;
          targetLanguage: string;
          translatedText: string;
        };
      }
    ) => {
      try {
        const { recordingId, targetLanguage, translatedText } = input;

        // Find transcript by recordingId
        let transcript = await Transcript.findOne({ recordingId });

        if (!transcript) {
          return {
            success: false,
            message: 'Transcript not found',
            transcript: null,
          };
        }

        // Check if translation for this language already exists
        const existingTranslationIndex = transcript.translations.findIndex(
          (t) => t.language === targetLanguage
        );

        if (existingTranslationIndex >= 0) {
          // Update existing translation
          transcript.translations[existingTranslationIndex] = {
            language: targetLanguage,
            fullText: translatedText,
            translatedAt: new Date(),
          };
        } else {
          // Add new translation
          transcript.translations.push({
            language: targetLanguage,
            fullText: translatedText,
            translatedAt: new Date(),
          });
        }

        await transcript.save();

        return {
          success: true,
          message: 'Translation saved successfully',
          transcript,
        };
      } catch (error) {
        console.error('Error saving translation:', error);
        return {
          success: false,
          message: 'Failed to save translation',
          transcript: null,
        };
      }
    },
  },
};
