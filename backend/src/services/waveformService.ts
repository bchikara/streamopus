import ffmpeg from 'fluent-ffmpeg';
import path from 'path';
import fs from 'fs/promises';
import { logger } from '../utils/logger';
import { whitelistOption } from '../utils/ffmpegInput';

export class WaveformService {
  /**
   * Generate waveform data from an audio file
   * @param audioFilePath - Path to the audio file
   * @param samples - Number of waveform samples to generate (default: 500)
   * @returns Array of amplitude values (0-1)
   */
  static async generateWaveform(audioFilePath: string, samples: number = 500): Promise<number[]> {
    try {
      logger.debug('Generating waveform', { audioFilePath });
      logger.debug('Waveform samples config', { samples });

      // Create a temporary file for the raw audio data
      const tempDir = path.join(process.cwd(), 'temp');
      await fs.mkdir(tempDir, { recursive: true });
      const tempFile = path.join(tempDir, `waveform-${Date.now()}.raw`);

      // Extract raw audio data using ffmpeg
      await new Promise<void>((resolve, reject) => {
        ffmpeg(audioFilePath)
          .inputOptions(whitelistOption(audioFilePath))
          .outputOptions([
            '-f s16le',        // Signed 16-bit little-endian PCM
            '-ac 1',           // Mono channel
            '-ar 8000',        // Sample rate 8000 Hz (lower = faster processing)
          ])
          .output(tempFile)
          .on('end', () => resolve())
          .on('error', (err) => reject(err))
          .run();
      });

      // Read the raw audio data
      const rawData = await fs.readFile(tempFile);

      // Convert to 16-bit integers
      const audioData: number[] = [];
      for (let i = 0; i < rawData.length; i += 2) {
        const sample = rawData.readInt16LE(i);
        audioData.push(sample);
      }

      // Calculate samples per bucket
      const samplesPerBucket = Math.floor(audioData.length / samples);
      const waveformData: number[] = [];

      // Generate waveform by finding peak amplitude in each bucket
      for (let i = 0; i < samples; i++) {
        const start = i * samplesPerBucket;
        const end = start + samplesPerBucket;
        let max = 0;

        for (let j = start; j < end && j < audioData.length; j++) {
          const abs = Math.abs(audioData[j]);
          if (abs > max) max = abs;
        }

        // Normalize to 0-1 range (16-bit max is 32767)
        waveformData.push(max / 32767);
      }

      // Clean up temp file
      await fs.unlink(tempFile).catch(() => {});

      logger.debug('Waveform generated', { dataPoints: waveformData.length });
      logger.debug('Waveform sample values', { preview: waveformData.slice(0, 10).map((v: number) => v.toFixed(3)) });

      return waveformData;
    } catch (error) {
      logger.error('Error generating waveform:', error as Error);
      throw error;
    }
  }

  /**
   * Generate a simplified waveform with fewer samples for quick preview
   * @param audioFilePath - Path to the audio file
   * @returns Array of amplitude values (0-1) with 200 samples
   */
  static async generateQuickWaveform(audioFilePath: string): Promise<number[]> {
    return this.generateWaveform(audioFilePath, 200);
  }

  /**
   * Generate a detailed waveform with more samples for high quality visualization
   * @param audioFilePath - Path to the audio file
   * @returns Array of amplitude values (0-1) with 1000 samples
   */
  static async generateDetailedWaveform(audioFilePath: string): Promise<number[]> {
    return this.generateWaveform(audioFilePath, 1000);
  }
}
