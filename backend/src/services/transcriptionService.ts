import fs from 'fs';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { aiRegistry, transcriber } from './aiProviders';
import { canonicalLanguage } from '../utils/languages/catalog';
import { providerCode } from '../utils/languages/providerLanguages';

import type { TranscriptWord, Transcript } from '../types/services';

export type { TranscriptWord, Transcript } from '../types/services';

export class TranscriptionService {
  /**
   * Transcribe one audio file with the configured provider (services/aiProviders/:
   * local Whisper, Deepgram, AssemblyAI or OpenAI). Throws NotSetUpError when none is set up.
   * @param language - Optional ISO 639-1 code. Auto-detect if not provided.
   * @param recordingId - Lets the local service send progress for a whole-file request.
   */
  static async transcribeAudio(audioPath: string, language?: string, recordingId?: string): Promise<Transcript> {
    if (!fs.existsSync(audioPath)) throw new Error(`Audio file not found: ${audioPath}`);
    const provider = transcriber();
    logger.debug('Transcribing', { provider: provider.id, language: language || 'auto-detect', recordingId });
    try {
      const asked = language ? providerCode('transcribe', provider.id, language) : undefined;
      const heard = await provider.transcribe({ file: audioPath, language: asked, recordingId, ...(env.TRANSCRIBE_TIMEOUT_MS > 0 ? { timeoutMs: env.TRANSCRIBE_TIMEOUT_MS } : {}) });
      // Stored in Cue's spelling (Whisper says 'jw' for Javanese); an asked language stays as asked.
      const transcript = { ...heard, language: language ?? canonicalLanguage(heard.language) ?? heard.language };
      logger.debug('Transcription completed', { provider: provider.id, language: transcript.language, words: transcript.words.length, duration: transcript.duration });
      return transcript;
    } catch (error) {
      logger.error('Transcription error', { provider: provider.id, error: (error as Error).message });
      throw error;
    }
  }

  /** How long files are sent: in ~5 minute pieces, or whole (hosted providers that keep speakers across the take). */
  static mode(): 'pieces' | 'whole' {
    return aiRegistry().transcriber?.mode ?? 'pieces';
  }

  /** Largest file the provider takes in one request (Infinity when it has no limit). */
  static maxUploadBytes(): number {
    return aiRegistry().transcriber?.maxUploadBytes ?? Number.POSITIVE_INFINITY;
  }

  /**
   * Convert transcript words to SRT format for captions
   * @param words - Array of transcript words
   * @returns SRT formatted string
   */
  static convertToSRT(words: TranscriptWord[]): string {
    let srt = '';
    let counter = 1;

    // Group words into subtitle segments (max 10 words or 5 seconds per segment)
    const segments: TranscriptWord[][] = [];
    let currentSegment: TranscriptWord[] = [];
    let segmentStartTime = 0;

    words.forEach((word, index) => {
      if (currentSegment.length === 0) {
        segmentStartTime = word.start;
      }

      currentSegment.push(word);

      // Create new segment if:
      // 1. We have 10 words, or
      // 2. Segment duration exceeds 5 seconds, or
      // 3. This is the last word
      const segmentDuration = word.end - segmentStartTime;
      if (
        currentSegment.length >= 10 ||
        segmentDuration >= 5 ||
        index === words.length - 1
      ) {
        segments.push([...currentSegment]);
        currentSegment = [];
      }
    });

    // Convert each segment to SRT format
    segments.forEach((segment) => {
      const startTime = this.formatSRTTime(segment[0].start);
      const endTime = this.formatSRTTime(segment[segment.length - 1].end);
      const text = segment.map((w) => w.text).join(' ');

      srt += `${counter}\n`;
      srt += `${startTime} --> ${endTime}\n`;
      srt += `${text}\n\n`;
      counter++;
    });

    return srt;
  }

  /**
   * Format time in SRT format (00:00:00,000)
   * @param seconds - Time in seconds
   * @returns SRT formatted time string
   */
  private static formatSRTTime(seconds: number): string {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const secs = Math.floor(seconds % 60);
    const milliseconds = Math.floor((seconds % 1) * 1000);

    return `${hours.toString().padStart(2, '0')}:${minutes
      .toString()
      .padStart(2, '0')}:${secs.toString().padStart(2, '0')},${milliseconds
      .toString()
      .padStart(3, '0')}`;
  }

  /**
   * Convert transcript words to VTT format for captions
   * @param words - Array of transcript words
   * @returns VTT formatted string
   */
  static convertToVTT(words: TranscriptWord[]): string {
    let vtt = 'WEBVTT\n\n';

    const srt = this.convertToSRT(words);
    // Convert SRT to VTT (just replace commas with periods in timestamps)
    const vttContent = srt.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');

    vtt += vttContent;
    return vtt;
  }
}
