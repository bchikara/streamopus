import axios from 'axios';
import path from 'path';
import fs from 'fs';

const TRANSCRIPTION_API_URL = process.env.TRANSCRIPTION_API_URL || 'http://localhost:5002';

export interface TranscriptWord {
  start: number;
  end: number;
  text: string;
  confidence?: number;
}

export interface Transcript {
  language: string;
  words: TranscriptWord[];
  fullText: string;
  duration: number;
}

export class TranscriptionService {
  /**
   * Transcribe an audio file using Whisper
   * @param audioPath - Absolute path to the audio file
   * @param language - Optional language code (e.g., 'en'). Auto-detect if not provided.
   * @param recordingId - Optional recording ID for progress tracking
   * @returns Transcript object with word-level timestamps
   */
  static async transcribeAudio(
    audioPath: string,
    language?: string,
    recordingId?: string
  ): Promise<Transcript> {
    try {
      // Verify file exists
      if (!fs.existsSync(audioPath)) {
        throw new Error(`Audio file not found: ${audioPath}`);
      }

      console.log(`🎤 Sending transcription request to Whisper service...`);
      console.log(`   Audio file: ${audioPath}`);
      console.log(`   Language: ${language || 'auto-detect'}`);
      console.log(`   Recording ID: ${recordingId || 'N/A'}`);

      // Call Whisper transcription service
      const response = await axios.post(
        `${TRANSCRIPTION_API_URL}/transcribe`,
        {
          audio_path: audioPath,
          language: language || null,
          recording_id: recordingId || null, // Pass recording_id for progress tracking
        },
        {
          timeout: 600000, // 10 minute timeout for long audio files
        }
      );

      if (!response.data.success) {
        throw new Error(response.data.error || 'Transcription failed');
      }

      const transcript = response.data.transcript;

      console.log(`✅ Transcription completed successfully!`);
      console.log(`   Language: ${transcript.language}`);
      console.log(`   Words: ${transcript.words.length}`);
      console.log(`   Duration: ${transcript.duration}s`);
      console.log(`   Text preview: ${transcript.fullText.substring(0, 100)}...`);

      return transcript;
    } catch (error: any) {
      console.error(`❌ Transcription error:`, error.message);

      // Check if Whisper service is running
      if (error.code === 'ECONNREFUSED') {
        throw new Error(
          `Cannot connect to transcription service at ${TRANSCRIPTION_API_URL}. ` +
          `Make sure the service is running on port 5002.`
        );
      }

      // Timeout error
      if (error.code === 'ETIMEDOUT' || error.code === 'ECONNABORTED') {
        throw new Error(
          `Transcription timeout. The audio file may be too long. ` +
          `Consider splitting it into smaller segments.`
        );
      }

      throw error;
    }
  }

  /**
   * Check if transcription service is healthy
   * @returns true if service is running and healthy
   */
  static async checkHealth(): Promise<boolean> {
    try {
      const response = await axios.get(`${TRANSCRIPTION_API_URL}/health`, {
        timeout: 5000,
      });
      return response.data.status === 'healthy';
    } catch (error) {
      console.error('Transcription service health check failed:', error);
      return false;
    }
  }

  /**
   * Get list of available Whisper models
   * @returns List of available models with details
   */
  static async getAvailableModels(): Promise<any> {
    try {
      const response = await axios.get(`${TRANSCRIPTION_API_URL}/models`);
      return response.data;
    } catch (error) {
      console.error('Failed to get available models:', error);
      return null;
    }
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
