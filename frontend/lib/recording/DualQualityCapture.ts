/**
 * Dual-Quality Capture System
 *
 * Captures video at two different qualities simultaneously:
 * - High quality for local recording (e.g., 4K)
 * - Low quality for WebRTC streaming (e.g., 720p)
 *
 * This allows recording high-quality content while minimizing
 * bandwidth usage for real-time streaming.
 *
 * Approach: Riverside.fm-style canvas downscaling
 */

import { RecordingQuality, QUALITY_PRESETS } from '@/types/recording';

interface DualQualityStreams {
  recordingStream: MediaStream;  // High quality for local recording
  streamingStream: MediaStream;  // Low quality for WebRTC
  cleanup: () => void;           // Cleanup function to stop downscaling
}

interface DualQualityCaptureOptions {
  sourceStream: MediaStream;
  recordingQuality: RecordingQuality;
  streamingQuality: '1080p' | '720p' | '480p';
}

export class DualQualityCapture {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private video: HTMLVideoElement | null = null;
  private animationFrameId: number | null = null;
  private streamingStream: MediaStream | null = null;

  /**
   * Create dual-quality streams from a source stream
   */
  async createDualStreams(options: DualQualityCaptureOptions): Promise<DualQualityStreams> {
    const { sourceStream, recordingQuality, streamingQuality } = options;

    console.log('[DualQualityCapture] Creating dual streams:', {
      recordingQuality,
      streamingQuality
    });

    // Get quality configurations
    const recordingConfig = QUALITY_PRESETS[recordingQuality];
    const streamingConfig = QUALITY_PRESETS[streamingQuality === '1080p' ? '1080p' : streamingQuality === '720p' ? '720p' : '480p'];

    // If recording and streaming qualities are the same, no need for dual capture
    if (recordingQuality === streamingQuality) {
      console.log('[DualQualityCapture] Same quality for recording and streaming, using source stream');
      return {
        recordingStream: sourceStream,
        streamingStream: sourceStream,
        cleanup: () => {
          console.log('[DualQualityCapture] Cleanup (no-op for same quality)');
        }
      };
    }

    // Create high-quality stream for recording
    const videoTrack = sourceStream.getVideoTracks()[0];
    const audioTracks = sourceStream.getAudioTracks();

    if (!videoTrack) {
      console.warn('[DualQualityCapture] No video track found, returning source stream');
      return {
        recordingStream: sourceStream,
        streamingStream: sourceStream,
        cleanup: () => {}
      };
    }

    // Apply recording quality constraints to source stream
    try {
      await videoTrack.applyConstraints({
        width: { ideal: recordingConfig.width },
        height: { ideal: recordingConfig.height },
        frameRate: { ideal: recordingConfig.frameRate }
      });
      console.log('[DualQualityCapture] Applied recording constraints:', {
        width: recordingConfig.width,
        height: recordingConfig.height,
        frameRate: recordingConfig.frameRate
      });
    } catch (error) {
      console.warn('[DualQualityCapture] Failed to apply recording constraints:', error);
    }

    // Create canvas for downscaling
    this.canvas = document.createElement('canvas');
    this.canvas.width = streamingConfig.width;
    this.canvas.height = streamingConfig.height;
    this.ctx = this.canvas.getContext('2d', {
      alpha: false,
      desynchronized: true // Better performance
    });

    if (!this.ctx) {
      throw new Error('Failed to get canvas context');
    }

    // Create video element to draw from
    this.video = document.createElement('video');
    this.video.srcObject = sourceStream;
    this.video.autoplay = true;
    this.video.muted = true;
    this.video.playsInline = true;

    // Wait for video to be ready
    await new Promise<void>((resolve) => {
      if (this.video) {
        this.video.onloadedmetadata = () => {
          this.video!.play();
          resolve();
        };
      }
    });

    // Start downscaling loop
    const drawFrame = () => {
      if (this.ctx && this.video && this.canvas) {
        try {
          this.ctx.drawImage(
            this.video,
            0,
            0,
            this.canvas.width,
            this.canvas.height
          );
        } catch (error) {
          console.error('[DualQualityCapture] Error drawing frame:', error);
        }
      }
      this.animationFrameId = requestAnimationFrame(drawFrame);
    };

    drawFrame();

    // Capture low-quality stream from canvas
    const canvasStream = this.canvas.captureStream(streamingConfig.frameRate);

    // Add audio tracks to streaming stream
    const streamingStreamWithAudio = new MediaStream([
      ...canvasStream.getVideoTracks(),
      ...audioTracks
    ]);

    this.streamingStream = streamingStreamWithAudio;

    console.log('[DualQualityCapture] ✅ Dual streams created successfully');

    return {
      recordingStream: sourceStream,  // High quality for recording
      streamingStream: streamingStreamWithAudio,  // Low quality for streaming
      cleanup: () => this.cleanup()
    };
  }

  /**
   * Cleanup resources
   */
  private cleanup(): void {
    console.log('[DualQualityCapture] Cleaning up resources');

    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }

    if (this.video) {
      this.video.pause();
      this.video.srcObject = null;
      this.video = null;
    }

    if (this.streamingStream) {
      this.streamingStream.getTracks().forEach(track => {
        if (track.kind === 'video') {
          track.stop(); // Only stop the canvas video track, keep audio
        }
      });
      this.streamingStream = null;
    }

    this.canvas = null;
    this.ctx = null;
  }

  /**
   * Static helper to check if dual-quality capture is beneficial
   */
  static shouldUseDualCapture(
    recordingQuality: RecordingQuality,
    streamingQuality: '1080p' | '720p' | '480p'
  ): boolean {
    const recordingConfig = QUALITY_PRESETS[recordingQuality];
    const streamingConfig = QUALITY_PRESETS[streamingQuality === '1080p' ? '1080p' : streamingQuality === '720p' ? '720p' : '480p'];

    // Use dual capture if there's a significant difference in quality
    const recordingPixels = recordingConfig.width * recordingConfig.height;
    const streamingPixels = streamingConfig.width * streamingConfig.height;

    // At least 25% difference in pixel count
    return recordingPixels > streamingPixels * 1.25;
  }

  /**
   * Get estimated bandwidth savings
   */
  static getBandwidthSavings(
    recordingQuality: RecordingQuality,
    streamingQuality: '1080p' | '720p' | '480p'
  ): { saved: number; percentage: number } {
    const recordingConfig = QUALITY_PRESETS[recordingQuality];
    const streamingConfig = QUALITY_PRESETS[streamingQuality === '1080p' ? '1080p' : streamingQuality === '720p' ? '720p' : '480p'];

    const recordingBitrate = recordingConfig.videoBitsPerSecond;
    const streamingBitrate = streamingConfig.videoBitsPerSecond;

    const saved = recordingBitrate - streamingBitrate;
    const percentage = Math.round((saved / recordingBitrate) * 100);

    return { saved, percentage };
  }
}

/**
 * Helper function to create dual-quality streams
 */
export async function createDualQualityStreams(
  options: DualQualityCaptureOptions
): Promise<DualQualityStreams> {
  const capture = new DualQualityCapture();
  return await capture.createDualStreams(options);
}
