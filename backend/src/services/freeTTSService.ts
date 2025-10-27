import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import { createWriteStream } from 'fs';
import { v4 as uuidv4 } from 'uuid';

// TTS Service URL (your Python service)
const TTS_SERVICE_URL = process.env.TTS_SERVICE_URL || 'http://localhost:5001';

// Uploads directory for storing audio files
const UPLOADS_DIR = path.join(process.cwd(), 'uploads');
const AUDIO_DIR = path.join(UPLOADS_DIR, 'audio');

export interface FreeVoiceOption {
  id: string;
  name: string;
  gender: 'male' | 'female' | 'neutral';
  language: string;
  description: string;
  quality: string;
  supportsCloning: boolean;
}

export interface GenerateFreeVoiceInput {
  text: string;
  voiceId: string;
  projectId: string;
  speed?: number;
}

export interface GenerateFreeVoiceResult {
  success: boolean;
  message: string;
  audioUrl?: string;
  duration?: number;
  voiceName?: string;
  fileSize?: number;
}

/**
 * Ensure the audio directory exists
 */
async function ensureAudioDirectory(): Promise<void> {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
  if (!fs.existsSync(AUDIO_DIR)) {
    fs.mkdirSync(AUDIO_DIR, { recursive: true });
  }
}

/**
 * Download audio file from TTS service and save locally
 * @param ttsAudioUrl - The HTTP URL from TTS service
 * @param voiceId - Voice ID for filename
 * @returns Local file path relative to uploads directory
 */
async function downloadAndSaveAudio(ttsAudioUrl: string, voiceId: string): Promise<string> {
  try {
    // Ensure directory exists
    await ensureAudioDirectory();

    // Generate unique filename
    const uniqueId = uuidv4();
    const extension = path.extname(ttsAudioUrl) || '.wav';
    const filename = `${voiceId}_${uniqueId}${extension}`;
    const localFilePath = path.join(AUDIO_DIR, filename);

    console.log(`Downloading audio from TTS service: ${ttsAudioUrl}`);
    console.log(`Saving to local file: ${localFilePath}`);

    // Download the file from TTS service
    const response = await axios({
      method: 'GET',
      url: ttsAudioUrl,
      responseType: 'stream',
      timeout: 1800000, // 30 minute timeout for very large files
    });

    // Save to local file using stream pipeline
    const writeStream = createWriteStream(localFilePath);
    await pipeline(response.data, writeStream);

    // Return relative path from project root (includes 'uploads/' prefix)
    const relativePath = path.join('uploads', 'audio', filename);
    console.log(`Audio file saved successfully: ${relativePath}`);

    return relativePath;
  } catch (error: any) {
    console.error('Error downloading audio file:', error);
    throw new Error(`Failed to download audio: ${error.message}`);
  }
}

/**
 * Get all available free voices from TTS service
 */
export async function getFreeTTSVoices(): Promise<FreeVoiceOption[]> {
  try {
    const response = await axios.get(`${TTS_SERVICE_URL}/voices`);

    if (response.data.success) {
      return response.data.voices;
    }

    return [];
  } catch (error) {
    console.error('Error fetching TTS voices:', error);
    return [];
  }
}

/**
 * Generate voice using free TTS service
 * Downloads the audio file from TTS service and stores it locally
 */
export async function generateFreeTTSVoice(
  input: GenerateFreeVoiceInput
): Promise<GenerateFreeVoiceResult> {
  try {
    const { text, voiceId, projectId, speed = 1.0 } = input;

    console.log('\n' + '='.repeat(80));
    console.log('🎙️  BACKEND → CALLING TTS SERVICE');
    console.log('='.repeat(80));
    console.log(`📝 Voice ID: ${voiceId}`);
    console.log(`📏 Text length: ${text.length} characters (~${text.split(/\s+/).length} words)`);
    console.log(`⚙️  Speed: ${speed}x`);
    console.log(`🔗 TTS Service URL: ${TTS_SERVICE_URL}/generate`);
    console.log('='.repeat(80));

    // Call Python TTS service - it returns JSON with audio URL
    // For long texts with chunking, this can take several minutes
    const response = await axios.post(
      `${TTS_SERVICE_URL}/generate`,
      {
        text,
        voiceId: voiceId,
        speed,
      },
      {
        timeout: 1800000, // 30 minute timeout for long text with chunking
      }
    );

    // Parse JSON response from TTS service
    const data = response.data;

    if (!data.success) {
      throw new Error(data.message || 'TTS generation failed');
    }

    const ttsAudioUrl = data.audioUrl; // HTTP URL from TTS service
    const duration = data.duration || 0;
    const filename = data.filename || `${voiceId}_unknown.wav`;
    const fileSize = data.fileSize || 0;

    console.log(`✅ TTS service generated audio: ${filename} (${duration}s, ${(fileSize / 1024).toFixed(2)} KB)`);
    console.log(`📥 Downloading audio from TTS service to backend...`);

    // Download the audio file from TTS service and save locally
    const localFilePath = await downloadAndSaveAudio(ttsAudioUrl, voiceId);

    console.log(`✅ Audio file saved to backend: ${localFilePath}`);
    console.log('='.repeat(80));
    console.log('✅ TTS AUDIO GENERATION COMPLETE');
    console.log('='.repeat(80) + '\n');

    return {
      success: true,
      message: 'Voice generated successfully',
      audioUrl: localFilePath, // NOW RETURNS LOCAL FILE PATH instead of HTTP URL
      duration: duration,
      voiceName: data.voiceName || voiceId,
      fileSize: fileSize,
    };
  } catch (error: any) {
    console.error('❌ Error generating free TTS voice:', error);
    return {
      success: false,
      message: error.response?.data?.message || error.message || 'Failed to generate voice',
    };
  }
}

/**
 * Generate voice preview
 */
export async function generateFreeTTSPreview(
  voiceId: string
): Promise<GenerateFreeVoiceResult> {
  try {
    console.log(`Generating preview for voice: ${voiceId}`);

    const previewText = 'Hello, this is a preview of my voice.';

    return await generateFreeTTSVoice({
      text: previewText,
      voiceId: voiceId,
      projectId: 'previews',
      speed: 1.0,
    });
  } catch (error: any) {
    console.error('Error generating preview:', error);
    return {
      success: false,
      message: error.message || 'Failed to generate preview',
    };
  }
}

/**
 * Check if TTS service is healthy
 */
export async function checkTTSHealth(): Promise<boolean> {
  try {
    const response = await axios.get(`${TTS_SERVICE_URL}/health`, {
      timeout: 5000,
    });
    return response.data.status === 'healthy' || response.data.status === 'ok';
  } catch (error) {
    console.error('TTS service health check failed:', error);
    return false;
  }
}
