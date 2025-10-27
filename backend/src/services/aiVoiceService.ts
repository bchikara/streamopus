import { generateFreeTTSVoice } from './freeTTSService';

export interface VoiceOption {
  id: string;
  name: string;
  gender: 'male' | 'female' | 'neutral';
  provider: 'free';
  voiceId: string;
  description: string;
  previewUrl?: string;
}

// All 20 free voices using VCTK multi-speaker TTS
export const VOICE_OPTIONS: VoiceOption[] = [
  // Female voices (10 total)
  {
    id: 'jenny',
    name: 'Jenny',
    gender: 'female',
    provider: 'free',
    voiceId: 'jenny',
    description: 'Clear, professional female voice',
  },
  {
    id: 'emily',
    name: 'Emily',
    gender: 'female',
    provider: 'free',
    voiceId: 'emily',
    description: 'Smooth, natural female voice',
  },
  {
    id: 'mary',
    name: 'Mary',
    gender: 'female',
    provider: 'free',
    voiceId: 'mary',
    description: 'Expressive, warm female voice',
  },
  {
    id: 'sarah',
    name: 'Sarah',
    gender: 'female',
    provider: 'free',
    voiceId: 'sarah',
    description: 'Energetic, upbeat female voice',
  },
  {
    id: 'rachel',
    name: 'Rachel',
    gender: 'female',
    provider: 'free',
    voiceId: 'rachel',
    description: 'Confident, articulate female voice',
  },
  {
    id: 'laura',
    name: 'Laura',
    gender: 'female',
    provider: 'free',
    voiceId: 'laura',
    description: 'Gentle, soothing female voice',
  },
  {
    id: 'emma',
    name: 'Emma',
    gender: 'female',
    provider: 'free',
    voiceId: 'emma',
    description: 'Bright, cheerful female voice',
  },
  {
    id: 'sophia',
    name: 'Sophia',
    gender: 'female',
    provider: 'free',
    voiceId: 'sophia',
    description: 'Professional, polished female voice',
  },
  {
    id: 'olivia',
    name: 'Olivia',
    gender: 'female',
    provider: 'free',
    voiceId: 'olivia',
    description: 'Friendly, approachable female voice',
  },
  {
    id: 'isabella',
    name: 'Isabella',
    gender: 'female',
    provider: 'free',
    voiceId: 'isabella',
    description: 'Elegant, refined female voice',
  },
  // Male voices (10 total)
  {
    id: 'james',
    name: 'James',
    gender: 'male',
    provider: 'free',
    voiceId: 'james',
    description: 'Strong, confident male voice',
  },
  {
    id: 'david',
    name: 'David',
    gender: 'male',
    provider: 'free',
    voiceId: 'david',
    description: 'Deep, authoritative male voice',
  },
  {
    id: 'michael',
    name: 'Michael',
    gender: 'male',
    provider: 'free',
    voiceId: 'michael',
    description: 'Professional, articulate male voice',
  },
  {
    id: 'alex',
    name: 'Alex',
    gender: 'male',
    provider: 'free',
    voiceId: 'alex',
    description: 'Versatile, clear male voice',
  },
  {
    id: 'william',
    name: 'William',
    gender: 'male',
    provider: 'free',
    voiceId: 'william',
    description: 'Calm, steady male voice',
  },
  {
    id: 'robert',
    name: 'Robert',
    gender: 'male',
    provider: 'free',
    voiceId: 'robert',
    description: 'Mature, reliable male voice',
  },
  {
    id: 'thomas',
    name: 'Thomas',
    gender: 'male',
    provider: 'free',
    voiceId: 'thomas',
    description: 'Friendly, engaging male voice',
  },
  {
    id: 'christopher',
    name: 'Christopher',
    gender: 'male',
    provider: 'free',
    voiceId: 'christopher',
    description: 'Dynamic, energetic male voice',
  },
  {
    id: 'daniel',
    name: 'Daniel',
    gender: 'male',
    provider: 'free',
    voiceId: 'daniel',
    description: 'Warm, approachable male voice',
  },
  {
    id: 'matthew',
    name: 'Matthew',
    gender: 'male',
    provider: 'free',
    voiceId: 'matthew',
    description: 'Smooth, sophisticated male voice',
  },
];

export interface GenerateVoiceInput {
  text: string;
  voiceId: string;
  projectId: string;
  speed?: number; // 0.25 to 4.0
  format?: 'mp3' | 'opus' | 'aac' | 'flac';
}

export interface GenerateVoiceResult {
  success: boolean;
  message: string;
  audioUrl?: string;
  duration?: number;
  voiceName?: string;
  fileSize?: number;
}

/**
 * Generate AI voice from text using your free TTS service
 */
export async function generateAIVoice(
  input: GenerateVoiceInput
): Promise<GenerateVoiceResult> {
  try {
    const { text, voiceId, projectId, speed = 1.0 } = input;

    // Validate voice option
    const voiceOption = VOICE_OPTIONS.find((v) => v.id === voiceId);
    if (!voiceOption) {
      return {
        success: false,
        message: 'Invalid voice option',
      };
    }

    console.log(`Generating voice with ${voiceOption.name} using free TTS service...`);

    // Use your free TTS service
    const result = await generateFreeTTSVoice({
      text,
      voiceId: voiceOption.voiceId,
      projectId,
      speed,
    });

    if (result.success) {
      // Estimate duration (rough calculation: 150 words per minute)
      const wordCount = text.split(/\s+/).length;
      const estimatedDuration = Math.ceil((wordCount / 150) * 60);

      return {
        success: true,
        message: 'Voice generated successfully',
        audioUrl: result.audioUrl,
        duration: estimatedDuration,
        voiceName: voiceOption.name,
        fileSize: result.fileSize,
      };
    } else {
      return {
        success: false,
        message: result.message || 'Failed to generate voice',
      };
    }
  } catch (error: any) {
    console.error('Error generating AI voice:', error);
    return {
      success: false,
      message: error.message || 'Failed to generate voice',
    };
  }
}

/**
 * Generate voice preview (shorter version)
 */
export async function generateVoicePreview(
  voiceId: string
): Promise<GenerateVoiceResult> {
  const previewText = 'Hello, this is a preview of my voice. I can help you create professional voice overs for your content.';

  return generateAIVoice({
    text: previewText,
    voiceId: voiceId,
    projectId: 'previews',
    speed: 1.0,
    format: 'mp3',
  });
}

/**
 * Get all available voice options
 */
export function getVoiceOptions(): VoiceOption[] {
  return VOICE_OPTIONS;
}

/**
 * Get voice options by gender
 */
export function getVoiceOptionsByGender(
  gender: 'male' | 'female' | 'neutral'
): VoiceOption[] {
  return VOICE_OPTIONS.filter((v) => v.gender === gender);
}
