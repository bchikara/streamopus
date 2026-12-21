import ffmpeg from 'fluent-ffmpeg';
import path from 'path';
import fs from 'fs';
import { randomUUID } from 'crypto';
import { logger } from '../utils/logger';
import { whitelistOption } from '../utils/ffmpegInput';
import { pickPosterTime } from './thumbnails/frames';

export class AudioExtractionService {
  /**
   * Extract audio from video file while preserving original quality
   * @param videoPath - Path to the video file
   * @param recordingName - Name of the recording (used for audio filename)
   * @param onProgress - Optional callback for progress updates
   * @returns Promise<string> - Path to the extracted audio file
   */
  static async extractAudioFromVideo(
    videoPath: string,
    recordingName: string,
    onProgress?: (progress: number) => void
  ): Promise<string> {
    return new Promise((resolve, reject) => {
      try {
        // Create audio directory if it doesn't exist
        const audioDir = path.join(process.cwd(), 'uploads', 'audio');
        if (!fs.existsSync(audioDir)) {
          fs.mkdirSync(audioDir, { recursive: true });
        }

        // Generate output filename based on recording name
        // Remove extension from recording name if it has one
        // Never from the recording's name (user text): "../" would write
        // elsewhere, and two uploads named alike would share one file.
        const audioFileName = `audio_${randomUUID()}.mp3`;
        const outputPath = path.join(audioDir, audioFileName);

        logger.debug('Extracting audio from video...');
        // videoPath logged in caller
        // outputPath logged in caller

        // Extract audio with same quality as video
        ffmpeg(videoPath)
          .inputOptions(whitelistOption(videoPath))
          .noVideo() // Remove video stream
          .audioCodec('libmp3lame') // Use MP3 codec
          .audioBitrate('320k') // High quality audio (320kbps)
          .audioChannels(2) // Stereo
          .audioFrequency(48000) // 48kHz sample rate (high quality)
          .on('start', (commandLine) => {
            logger.debug('FFmpeg command', { commandLine });
          })
          .on('progress', (progress) => {
            if (progress.percent) {
              const percent = Math.round(progress.percent);
              logger.debug('Progress: ${percent}%');

              // Call progress callback if provided
              if (onProgress) {
                onProgress(percent);
              }
            }
          })
          .on('end', () => {
            logger.debug('Audio extraction completed');
            logger.debug('Audio extracted', { outputPath });
            resolve(outputPath);
          })
          .on('error', (err, stdout, stderr) => {
            logger.error('Audio extraction failed:', { error: err.message });
            logger.error('FFmpeg stderr output', { stderr });
            reject(new Error(`Audio extraction failed: ${err.message}`));
          })
          .save(outputPath);
      } catch (error) {
        logger.error('Audio extraction error:', error as Error);
        reject(error);
      }
    });
  }

  /**
   * Get audio file duration in seconds
   * @param audioPath - Path to the audio file
   * @returns Promise<number> - Duration in seconds
   */
  static async getAudioDuration(audioPath: string): Promise<number> {
    return this.getMediaDuration(audioPath);
  }

  /**
   * Generate a poster-frame thumbnail (JPG) from a video, from a frame that is
   * not black (about 10% in, else later; thumbnails/posterFrame.ts), scaled to
   * 640px wide. Returns the local JPG path, or null on failure — thumbnail
   * generation is best-effort and must never fail the job.
   */
  static async generatePosterFrame(videoPath: string): Promise<string | null> {
    const length = await this.getMediaDuration(videoPath);
    const t = await pickPosterTime(videoPath, length).catch(() => 1);
    const picked = await this.grabFrame(videoPath, t.toFixed(3));
    if (picked) return picked;
    // Nothing at that time (very short clip, or a seek past the end): the first frame.
    return this.grabFrame(videoPath, '00:00:00');
  }

  private static async grabFrame(videoPath: string, seek: string): Promise<string | null> {
    return new Promise((resolve) => {
      try {
        const thumbDir = path.join(process.cwd(), 'uploads', 'thumbnails');
        if (!fs.existsSync(thumbDir)) fs.mkdirSync(thumbDir, { recursive: true });
        const outPath = path.join(thumbDir, `thumb_${path.basename(videoPath, path.extname(videoPath))}_${Date.now()}.jpg`);

        ffmpeg(videoPath)
          .inputOptions(whitelistOption(videoPath))
          .on('end', () => {
            if (fs.existsSync(outPath) && fs.statSync(outPath).size > 0) resolve(outPath);
            else resolve(null);
          })
          .on('error', () => resolve(null))
          .outputOptions(['-ss', seek, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '3'])
          .save(outPath);
      } catch {
        resolve(null);
      }
    });
  }

  /**
   * Whether a media file contains at least one audio stream. Muted/silent
   * videos (screen recordings, exports) have none — extracting audio from them
   * makes FFmpeg error, so we probe first and skip extraction when false.
   */
  static async hasAudioStream(mediaPath: string): Promise<boolean> {
    return new Promise((resolve) => {
      ffmpeg.ffprobe(mediaPath, whitelistOption(mediaPath), (err, metadata) => {
        if (err) {
          logger.warn('Failed to probe for audio stream', { mediaPath, error: (err as Error).message });
          resolve(false);
          return;
        }
        const hasAudio = (metadata?.streams || []).some((s) => s.codec_type === 'audio');
        resolve(hasAudio);
      });
    });
  }

  /**
   * Get a media file's container duration in seconds (video OR audio).
   * Uses format.duration, which is present for silent videos too — unlike the
   * extracted audio file, whose duration is 0 when the source has no audio.
   * Returns 0 (never rejects) so a probe failure can't zero out a real duration.
   */
  static async getMediaDuration(mediaPath: string): Promise<number> {
    return new Promise((resolve) => {
      ffmpeg.ffprobe(mediaPath, whitelistOption(mediaPath), (err, metadata) => {
        if (err) {
          logger.warn('Failed to probe media duration', { mediaPath, error: (err as Error).message });
          resolve(0);
          return;
        }
        resolve(metadata?.format?.duration || 0);
      });
    });
  }

  /**
   * Check if ffmpeg is available
   * @returns Promise<boolean>
   */
  static async checkFFmpegAvailability(): Promise<boolean> {
    return new Promise((resolve) => {
      ffmpeg.getAvailableFormats((err) => {
        if (err) {
          logger.error('FFmpeg not available:', { error: err.message });
          resolve(false);
        } else {
          logger.debug('FFmpeg is available');
          resolve(true);
        }
      });
    });
  }
}
