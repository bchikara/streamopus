/**
 * Real-time Waveform Generator
 *
 * Generates waveform data from audio/video chunks during recording.
 * This eliminates the need for expensive post-processing with FFmpeg.
 *
 * Benefits:
 * - Zero post-processing delay
 * - Better scalability (distributed processing)
 * - Lower server costs
 * - Instant waveforms when recording ends
 */

export interface WaveformChunk {
  samples: number[];
  chunkIndex: number;
  timestamp: number;
}

export class WaveformGenerator {
  private audioContext: AudioContext | null = null;
  private samples: number[] = [];
  private chunkIndex: number = 0;
  private samplesPerChunk: number = 100; // 100 samples per chunk for smooth visualization

  constructor(samplesPerChunk: number = 100) {
    this.samplesPerChunk = samplesPerChunk;
  }

  /**
   * Initialize audio context (lazy initialization)
   */
  private getAudioContext(): AudioContext {
    if (!this.audioContext) {
      this.audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
    }
    return this.audioContext;
  }

  /**
   * Process an audio/video chunk and generate waveform samples
   *
   * @param blob - Audio or video blob from MediaRecorder
   * @param explicitChunkIndex - Optional explicit chunk index (to avoid closure issues)
   * @returns Waveform chunk with samples
   */
  async processChunk(blob: Blob, explicitChunkIndex?: number): Promise<WaveformChunk | null> {
    try {
      // Use explicit index if provided, otherwise use internal counter
      const chunkIndex = explicitChunkIndex !== undefined ? explicitChunkIndex : this.chunkIndex;

      console.log(`[WaveformGenerator] Processing chunk ${chunkIndex}, size: ${blob.size} bytes`);

      // Convert blob to ArrayBuffer
      const arrayBuffer = await blob.arrayBuffer();

      // Decode audio data using Web Audio API
      const audioContext = this.getAudioContext();
      let audioBuffer: AudioBuffer;

      try {
        audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
      } catch (decodeError) {
        console.warn(`[WaveformGenerator] Failed to decode audio data for chunk ${chunkIndex}:`, decodeError);
        // Skip this chunk if audio can't be decoded (e.g., video-only frames)
        return null;
      }

      console.log(`[WaveformGenerator] Chunk ${chunkIndex} decoded: ${audioBuffer.duration}s, ${audioBuffer.numberOfChannels} channels, ${audioBuffer.sampleRate}Hz`);

      // Extract channel data (mono or average of stereo)
      const channelData = this.getChannelData(audioBuffer);

      // Generate waveform samples for this chunk
      const chunkSamples = this.generateSamples(channelData);

      // Store in memory
      this.samples.push(...chunkSamples);

      const waveformChunk: WaveformChunk = {
        samples: chunkSamples,
        chunkIndex, // Use the determined chunk index
        timestamp: Date.now(),
      };

      // Only increment internal counter if using it
      if (explicitChunkIndex === undefined) {
        this.chunkIndex++;
      }

      console.log(`[WaveformGenerator] Generated ${chunkSamples.length} samples for chunk ${chunkIndex}`);

      return waveformChunk;
    } catch (error) {
      console.error('[WaveformGenerator] Error processing chunk:', error);
      return null;
    }
  }

  /**
   * Get channel data (mono or average of stereo)
   */
  private getChannelData(audioBuffer: AudioBuffer): Float32Array {
    if (audioBuffer.numberOfChannels === 1) {
      // Mono audio
      return audioBuffer.getChannelData(0);
    } else {
      // Stereo or multi-channel: average all channels
      const numChannels = audioBuffer.numberOfChannels;
      const length = audioBuffer.length;
      const averaged = new Float32Array(length);

      for (let i = 0; i < length; i++) {
        let sum = 0;
        for (let channel = 0; channel < numChannels; channel++) {
          sum += audioBuffer.getChannelData(channel)[i];
        }
        averaged[i] = sum / numChannels;
      }

      return averaged;
    }
  }

  /**
   * Generate waveform samples from channel data
   * Uses RMS (Root Mean Square) for accurate amplitude representation
   */
  private generateSamples(channelData: Float32Array): number[] {
    const samples: number[] = [];
    const samplesPerPoint = Math.floor(channelData.length / this.samplesPerChunk);

    if (samplesPerPoint === 0) {
      // Very short chunk, use entire chunk as one sample
      const rms = this.calculateRMS(channelData, 0, channelData.length);
      return [rms];
    }

    for (let i = 0; i < this.samplesPerChunk; i++) {
      const start = i * samplesPerPoint;
      const end = Math.min(start + samplesPerPoint, channelData.length);

      // Calculate RMS for this segment
      const rms = this.calculateRMS(channelData, start, end);
      samples.push(rms);
    }

    return samples;
  }

  /**
   * Calculate RMS (Root Mean Square) for a segment
   * Provides better amplitude representation than simple average
   */
  private calculateRMS(data: Float32Array, start: number, end: number): number {
    let sumSquares = 0;
    const length = end - start;

    for (let i = start; i < end; i++) {
      sumSquares += data[i] * data[i];
    }

    return Math.sqrt(sumSquares / length);
  }

  /**
   * Get the full waveform accumulated so far
   */
  getFullWaveform(): number[] {
    return this.samples;
  }

  /**
   * Get total number of samples generated
   */
  getTotalSamples(): number {
    return this.samples.length;
  }

  /**
   * Reset the generator for a new recording
   */
  reset(): void {
    this.samples = [];
    this.chunkIndex = 0;
    console.log('[WaveformGenerator] Reset');
  }

  /**
   * Cleanup and release resources
   */
  destroy(): void {
    if (this.audioContext) {
      this.audioContext.close();
      this.audioContext = null;
    }
    this.reset();
    console.log('[WaveformGenerator] Destroyed');
  }
}

/**
 * Helper function to normalize waveform data to 0-1 range
 * Useful for visualization
 */
export function normalizeWaveform(samples: number[]): number[] {
  if (samples.length === 0) return [];

  const max = Math.max(...samples);
  if (max === 0) return samples.map(() => 0);

  return samples.map(sample => sample / max);
}

/**
 * Helper function to downsample waveform for display
 * Reduces number of points for efficient rendering
 */
export function downsampleWaveform(samples: number[], targetPoints: number): number[] {
  if (samples.length <= targetPoints) return samples;

  const downsampled: number[] = [];
  const step = samples.length / targetPoints;

  for (let i = 0; i < targetPoints; i++) {
    const start = Math.floor(i * step);
    const end = Math.floor((i + 1) * step);
    const segment = samples.slice(start, end);

    // Use max value in segment for better peak representation
    const maxInSegment = Math.max(...segment);
    downsampled.push(maxInSegment);
  }

  return downsampled;
}
