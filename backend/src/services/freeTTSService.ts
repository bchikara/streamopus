import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { createWriteStream } from 'fs';
import { v4 as uuidv4 } from 'uuid';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { speechFileName } from '../utils/uploadsAccess';
import { NotSetUpError, ttsProvider } from './aiProviders';
import type { TtsResult, VoiceGender } from './aiProviders/types';
import type { FreeVoiceOption, GenerateFreeVoiceInput, GenerateFreeVoiceResult } from '../types/services';
import { comingSoon } from '../utils/comingSoon';

export type { FreeVoiceOption, GenerateFreeVoiceInput, GenerateFreeVoiceResult } from '../types/services';

/**
 * Speech from text through the configured TTS provider (services/aiProviders/:
 * ElevenLabs, Azure, Google, or the local XTTS service in development). The
 * audio is saved under uploads/audio and its path returned, as before.
 */

const UPLOADS_DIR = path.join(process.cwd(), 'uploads');
const AUDIO_DIR = path.join(UPLOADS_DIR, 'audio');
const TTS_TIMEOUT_MS = 30 * 60 * 1000;

function ensureAudioDirectory(): void {
  if (!fs.existsSync(AUDIO_DIR)) fs.mkdirSync(AUDIO_DIR, { recursive: true });
}

/** Writes the provider's audio (bytes, or a link from the local service) to uploads/audio; returns the relative path and size. */
async function saveAudio(result: TtsResult, voiceId: string, owner: string | 'preview' | null): Promise<{ file: string; size: number }> {
  ensureAudioDirectory();
  const ext = /^\.[a-z0-9]{2,4}$/i.test(result.ext) ? result.ext.toLowerCase() : '.wav';
  // Named for who asked, so only they can play it back (utils/uploadsAccess.ts).
  const filename = speechFileName(voiceId, uuidv4(), ext, owner);
  const localFilePath = path.join(AUDIO_DIR, filename);
  if (result.kind === 'bytes') {
    await fs.promises.writeFile(localFilePath, result.audio);
  } else {
    const response = await axios({ method: 'GET', url: result.url, responseType: 'stream', timeout: TTS_TIMEOUT_MS });
    await pipeline(response.data, createWriteStream(localFilePath));
  }
  return { file: path.join('uploads', 'audio', filename), size: (await fs.promises.stat(localFilePath)).size };
}

/** The local service's own voice list (development only). Hosted providers use Cue's list in aiVoiceService. */
export async function getFreeTTSVoices(): Promise<FreeVoiceOption[]> {
  try {
    const response = await axios.get(`${env.TTS_SERVICE_URL}/voices`);
    return response.data.success ? response.data.voices : [];
  } catch (error) {
    logger.error('Error fetching TTS voices:', error as Error);
    return [];
  }
}

export interface FreeVoiceRequest extends GenerateFreeVoiceInput {
  gender?: VoiceGender;
  /** Language of the text (ISO 639-1), when known. */
  language?: string;
}

export async function generateFreeTTSVoice(input: FreeVoiceRequest): Promise<GenerateFreeVoiceResult> {
  const { text, voiceId, speed = 1.0 } = input;
  try {
    const provider = ttsProvider();
    const result = await provider.synthesize({ text, voiceId, gender: input.gender ?? 'female', speed, language: input.language });
    const saved = await saveAudio(result, voiceId, input.projectId === 'previews' ? 'preview' : input.ownerId ?? null);
    const duration = result.kind === 'url' ? result.duration ?? 0 : 0;
    logger.info('TTS audio generated', { provider: provider.id, voiceId, fileSize: saved.size });
    return { success: true, message: 'Voice generated successfully', audioUrl: saved.file, duration, voiceName: voiceId, fileSize: saved.size };
  } catch (error) {
    if (error instanceof NotSetUpError) return { success: false, message: comingSoon('AI voices', true) };
    logger.error('TTS voice generation failed:', error as Error);
    return { success: false, message: 'Voice generation failed' };
  }
}
