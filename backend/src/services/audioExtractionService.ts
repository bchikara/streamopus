import ffmpeg from 'fluent-ffmpeg';
import path from 'path';
import fs from 'fs';
import { v4 as uuidv4 } from 'uuid';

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
        const baseFileName = recordingName.replace(/\.[^/.]+$/, '');
        const audioFileName = `${baseFileName}.mp3`;
        const outputPath = path.join(audioDir, audioFileName);

        console.log('🎵 Extracting audio from video...');
        console.log('   Input:', videoPath);
        console.log('   Output:', outputPath);

        // Extract audio with same quality as video
        ffmpeg(videoPath)
          .noVideo() // Remove video stream
          .audioCodec('libmp3lame') // Use MP3 codec
          .audioBitrate('320k') // High quality audio (320kbps)
          .audioChannels(2) // Stereo
          .audioFrequency(48000) // 48kHz sample rate (high quality)
          .on('start', (commandLine) => {
            console.log('   FFmpeg command:', commandLine);
          })
          .on('progress', (progress) => {
            if (progress.percent) {
              const percent = Math.round(progress.percent);
              console.log(`   Progress: ${percent}%`);

              // Call progress callback if provided
              if (onProgress) {
                onProgress(percent);
              }
            }
          })
          .on('end', () => {
            console.log('✅ Audio extraction completed');
            console.log('   Audio file:', outputPath);
            resolve(outputPath);
          })
          .on('error', (err, stdout, stderr) => {
            console.error('❌ Audio extraction failed:', err.message);
            console.error('   FFmpeg stderr:', stderr);
            reject(new Error(`Audio extraction failed: ${err.message}`));
          })
          .save(outputPath);
      } catch (error) {
        console.error('❌ Audio extraction error:', error);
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
    return new Promise((resolve, reject) => {
      ffmpeg.ffprobe(audioPath, (err, metadata) => {
        if (err) {
          console.error('❌ Failed to get audio duration:', err);
          reject(err);
          return;
        }

        const duration = metadata.format.duration || 0;
        resolve(duration);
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
          console.error('⚠️  FFmpeg not available:', err.message);
          resolve(false);
        } else {
          console.log('✅ FFmpeg is available');
          resolve(true);
        }
      });
    });
  }
}
