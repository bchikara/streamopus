import {
  generateAIVoice,
  generateVoicePreview,
  getVoiceOptions,
  getVoiceOptionsByGender,
  GenerateVoiceInput,
} from '../services/aiVoiceService';

export const aiVoiceResolvers = {
  Query: {
    // Get all available voice options
    voiceOptions: () => {
      return getVoiceOptions();
    },

    // Get voice options by gender
    voiceOptionsByGender: (_: any, { gender }: { gender: 'male' | 'female' | 'neutral' }) => {
      return getVoiceOptionsByGender(gender);
    },
  },

  Mutation: {
    // Generate AI voice from text
    generateAIVoice: async (_: any, { input }: { input: GenerateVoiceInput }) => {
      return await generateAIVoice(input);
    },

    // Generate voice preview
    generateVoicePreview: async (_: any, { voiceId }: { voiceId: string }) => {
      return await generateVoicePreview(voiceId);
    },
  },
};
