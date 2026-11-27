import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { createWriteStream } from 'fs';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../utils/logger';
import { speechFileName } from '../utils/uploadsAccess';
import type { FreeVoiceOption, GenerateFreeVoiceInput, GenerateFreeVoiceResult } from '../types/services';

export type { FreeVoiceOption, GenerateFreeVoiceInput, GenerateFreeVoiceResult } from '../types/services';

const TTS_SERVICE_URL = process.env.TTS_SERVICE_URL || 'http://localhost:5001';
const UPLOADS_DIR = path.join(process.cwd(), 'uploads');
const AUDIO_DIR = path.join(UPLOADS_DIR, 'audio');
const TTS_TIMEOUT_MS = 30 * 60 * 1000;

function ensureAudioDirectory(): void {
  if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  if (!fs.existsSync(AUDIO_DIR)) fs.mkdirSync(AUDIO_DIR, { recursive: true });
}

async function downloadAndSaveAudio(ttsAudioUrl: string, voiceId: string, owner: string | 'preview' | null): Promise<string> {
  try {
    ensureAudioDirectory();

    const uniqueId = uuidv4();
    const extension = path.extname(ttsAudioUrl) || '.wav';
    const filename = speechFileName(voiceId, uniqueId, extension, owner);
    const localFilePath = path.join(AUDIO_DIR, filename);

    const response = await axios({ method: 'GET', url: ttsAudioUrl, responseType: 'stream', timeout: TTS_TIMEOUT_MS });
    await pipeline(response.data, createWriteStream(localFilePath));

    return path.join('uploads', 'audio', filename);
  } catch (error) {
    logger.error('Error downloading audio file:', error as Error);
    throw new Error(`Failed to download audio: ${(error as Error).message}`);
  }
}

export async function getFreeTTSVoices(): Promise<FreeVoiceOption[]> {
  try {
    const response = await axios.get(`${TTS_SERVICE_URL}/voices`);
    return response.data.success ? response.data.voices : [];
  } catch (error) {
    logger.error('Error fetching TTS voices:', error as Error);
    return [];
  }
}

export async function generateFreeTTSVoice(input: GenerateFreeVoiceInput): Promise<GenerateFreeVoiceResult> {
  try {
    const { text, voiceId, speed = 1.0, projectId, ownerId } = input;

    const response = await axios.post(
      `${TTS_SERVICE_URL}/generate`,
      { text, voiceId, speed },
      { timeout: TTS_TIMEOUT_MS }
    );

    const data = response.data;
    if (!data.success) throw new Error(data.message || 'TTS generation failed');

    const ttsAudioUrl = data.audioUrl;
    const duration = data.duration || 0;
    const fileSize = data.fileSize || 0;

    const localFilePath = await downloadAndSaveAudio(ttsAudioUrl, voiceId, projectId === 'previews' ? 'preview' : ownerId ?? null);

    logger.info('TTS audio generated', { voiceId, duration, fileSize });

    return {
      success: true,
      message: 'Voice generated successfully',
      audioUrl: localFilePath,
      duration,
      voiceName: data.voiceName || voiceId,
      fileSize,
    };
  } catch (error) {
    logger.error('TTS voice generation failed:', error as Error);
    return {
      success: false,
      message: (error as { response?: { data?: { message?: string } } }).response?.data?.message || (error as Error).message || 'Voice generation failed',
    };
  }
}
