import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../utils/logger';
import type { MediaMetadata } from '../types/services';
import { ffArgs } from '../utils/ffmpegInput';

export type { MediaMetadata } from '../types/services';

// No shell: paths are arguments, never parsed as commands.
const execFileAsync = promisify(execFile);

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  sample_rate?: string;
  channels?: number;
}
interface FfprobeResult {
  format: {
    duration?: string;
    bit_rate?: string;
    format_name?: string;
    size?: string;
  };
  streams: FfprobeStream[];
}

export class FfmpegService {
  static async concatenateChunks(
    chunkPaths: string[],
    outputFileName: string,
    onProgress?: (progress: number) => void
  ): Promise<string> {
    const tempDir = path.join(process.cwd(), 'temp', 'concat');
    if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });

    const concatFilePath = path.join(tempDir, `concat-${uuidv4()}.txt`);
    fs.writeFileSync(concatFilePath, chunkPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n'));

    const uploadsDir = path.join(process.cwd(), 'uploads', 'recordings');
    if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

    const outputPath = path.join(uploadsDir, `${outputFileName}.mp4`);
    const concatInput = chunkPaths.join('|');
    const ffmpegArgs = ['-i', `concat:${concatInput}`, '-c:v', 'libx264', '-crf', '23', '-preset', 'fast', '-c:a', 'aac', '-b:a', '128k', outputPath];

    try {
      await execFileAsync('ffmpeg', ffArgs('ffmpeg', ffmpegArgs), { maxBuffer: 50 * 1024 * 1024 });
      fs.unlinkSync(concatFilePath);
      if (onProgress) onProgress(100);
      return outputPath;
    } catch (error) {
      if (fs.existsSync(concatFilePath)) fs.unlinkSync(concatFilePath);
      logger.error('FFmpeg concatenation failed', error as Error);
      throw error;
    }
  }

  static async extractAudio(videoPath: string, outputFileName: string): Promise<string> {
    const uploadsDir = path.join(process.cwd(), 'uploads', 'audio');
    if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

    const audioPath = path.join(uploadsDir, `${outputFileName}.mp3`);
    const ffmpegArgs = ['-i', videoPath, '-vn', '-acodec', 'libmp3lame', '-q:a', '2', audioPath];

    try {
      await execFileAsync('ffmpeg', ffArgs('ffmpeg', ffmpegArgs));
      return audioPath;
    } catch (error) {
      logger.error('Audio extraction failed', error as Error);
      throw error;
    }
  }

  static async getVideoDuration(videoPath: string): Promise<number> {
    try {
      const { stdout } = await execFileAsync('ffprobe', ffArgs('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', videoPath]));
      return Math.floor(parseFloat(stdout.trim()));
    } catch (error) {
      logger.error('Failed to get video duration', error as Error);
      return 0;
    }
  }

  static async extractMediaMetadata(filePath: string): Promise<MediaMetadata> {
    try {
      const { stdout } = await execFileAsync('ffprobe', ffArgs('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', filePath]), { maxBuffer: 10 * 1024 * 1024 });
      const probe = JSON.parse(stdout) as FfprobeResult;

      const format = probe.format;
      const videoStream = probe.streams.find((s) => s.codec_type === 'video');
      const audioStream = probe.streams.find((s) => s.codec_type === 'audio');

      const metadata: MediaMetadata = {
        duration: parseFloat(format.duration || '') || 0,
        codec: videoStream?.codec_name || audioStream?.codec_name || 'unknown',
        bitrate: parseInt(format.bit_rate || '') || 0,
        format: format.format_name?.split(',')[0] || 'unknown',
        size: parseInt(format.size || '') || fs.statSync(filePath).size,
      };

      if (videoStream) {
        metadata.width = videoStream.width;
        metadata.height = videoStream.height;
        metadata.resolution = `${videoStream.width}x${videoStream.height}`;
        metadata.fps = eval(videoStream.r_frame_rate || '0');
        if (videoStream.width && videoStream.height) {
          const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);
          const d = gcd(videoStream.width, videoStream.height);
          metadata.aspectRatio = `${videoStream.width / d}:${videoStream.height / d}`;
        }
      }

      if (audioStream) {
        metadata.sampleRate = parseInt(audioStream.sample_rate || '') || 0;
        metadata.channels = audioStream.channels || 0;
        metadata.audioCodec = audioStream.codec_name;
      }

      return metadata;
    } catch (error) {
      logger.error('Failed to extract media metadata', error as Error);
      return { duration: 0, codec: 'unknown', bitrate: 0, format: 'unknown', size: fs.statSync(filePath).size };
    }
  }

  static async generateThumbnail(videoPath: string, outputFileName: string, timestamp = 2): Promise<string> {
    const tempDir = path.join(process.cwd(), 'temp', 'thumbnails');
    if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });

    const outputPath = path.join(tempDir, `${outputFileName}.jpg`);
    const ffmpegArgs = ['-ss', String(timestamp), '-i', videoPath, '-frames:v', '1', '-q:v', '2', '-vf', 'scale=1280:-1', outputPath];

    try {
      await execFileAsync('ffmpeg', ffArgs('ffmpeg', ffmpegArgs));
      if (!fs.existsSync(outputPath)) throw new Error('Thumbnail file was not created');
      return outputPath;
    } catch (error) {
      logger.error('Thumbnail generation failed', error as Error);
      throw error;
    }
  }
}
