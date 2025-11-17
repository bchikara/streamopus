/**
 * Stream-based Real-time Waveform Generator
 *
 * Uses Web Audio API's AnalyserNode to analyze live audio stream.
 * This solves the MediaRecorder chunk decoding issue where only the first
 * chunk contains necessary headers for decodeAudioData().
 *
 * Benefits:
 * - Works with ALL audio chunks (not just first one)
 * - True real-time generation (no async decoding)
 * - Lower CPU usage (no decoding overhead)
 * - More accurate timing alignment with recording
 */

export interface WaveformChunk {
  samples: number[];
  chunkIndex: number;
  timestamp: number;
}

export class StreamWaveformGenerator {
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private samples: number[] = [];
  private isRecording: boolean = false;
  private samplingInterval: number | null = null;
  private samplesPerSecond: number = 10; // 10 samples per second for smooth visualization
  private chunkDuration: number = 10000; // 10 seconds per chunk (matches MediaRecorder timeslice)

  constructor(samplesPerSecond: number = 10, chunkDuration: number = 10000) {
    this.samplesPerSecond = samplesPerSecond;
    this.chunkDuration = chunkDuration;
  }

  /**
   * Initialize audio context and connect to stream
   */
  async start(stream: MediaStream): Promise<void> {
    try {
      console.log('[StreamWaveformGenerator] Starting...');

      // Create audio context
      this.audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();

      // Create analyser node
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 2048; // Provides good time resolution
      this.analyser.smoothingTimeConstant = 0.3; // Slight smoothing

      // Connect stream to analyser
      this.source = this.audioContext.createMediaStreamSource(stream);
      this.source.connect(this.analyser);

      console.log(`[StreamWaveformGenerator] ✅ Connected to stream (sample rate: ${this.audioContext.sampleRate}Hz)`);

      // Start sampling
      this.isRecording = true;
      this.startSampling();
    } catch (error) {
      console.error('[StreamWaveformGenerator] Failed to start:', error);
      throw error;
    }
  }

  /**
   * Start periodic sampling of audio stream
   */
  private startSampling(): void {
    const intervalMs = 1000 / this.samplesPerSecond; // e.g., 100ms for 10 samples/sec

    this.samplingInterval = window.setInterval(() => {
      if (!this.isRecording || !this.analyser) {
        return;
      }

      // Get time-domain data from analyser
      const bufferLength = this.analyser.frequencyBinCount;
      const dataArray = new Float32Array(bufferLength);
      this.analyser.getFloatTimeDomainData(dataArray);

      // Calculate RMS (Root Mean Square) for this sample
      const rms = this.calculateRMS(dataArray);
      this.samples.push(rms);

      // Log every 10th sample to avoid spam
      if (this.samples.length % 10 === 0) {
        console.log(`[StreamWaveformGenerator] Captured ${this.samples.length} samples, latest RMS: ${rms.toFixed(4)}`);
      }
    }, intervalMs);

    console.log(`[StreamWaveformGenerator] Started sampling at ${this.samplesPerSecond} samples/second`);
  }

  /**
   * Calculate RMS (Root Mean Square) for amplitude
   */
  private calculateRMS(data: Float32Array): number {
    let sumSquares = 0;
    for (let i = 0; i < data.length; i++) {
      sumSquares += data[i] * data[i];
    }
    return Math.sqrt(sumSquares / data.length);
  }

  /**
   * Get waveform chunk for a specific recording chunk
   * Called when MediaRecorder produces a chunk
   *
   * @param chunkIndex - Index of the recording chunk
   * @returns Waveform chunk with samples for this time period
   */
  getChunkWaveform(chunkIndex: number): WaveformChunk | null {
    if (!this.isRecording) {
      console.warn('[StreamWaveformGenerator] Not recording, cannot get chunk waveform');
      return null;
    }

    // Calculate expected samples for this chunk
    const expectedSamplesPerChunk = (this.chunkDuration / 1000) * this.samplesPerSecond;
    const startIndex = Math.floor(chunkIndex * expectedSamplesPerChunk);
    const endIndex = Math.floor((chunkIndex + 1) * expectedSamplesPerChunk);

    // Extract samples for this chunk
    const chunkSamples = this.samples.slice(startIndex, endIndex);

    // Handle case where we don't have enough samples yet (recording just started)
    if (chunkSamples.length === 0) {
      console.warn(`[StreamWaveformGenerator] No samples available for chunk ${chunkIndex} yet`);
      return null;
    }

    console.log(`[StreamWaveformGenerator] Generated chunk ${chunkIndex}: ${chunkSamples.length} samples (expected ~${expectedSamplesPerChunk})`);

    return {
      samples: chunkSamples,
      chunkIndex,
      timestamp: Date.now(),
    };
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
   * Stop recording and sampling
   */
  stop(): void {
    console.log('[StreamWaveformGenerator] Stopping...');

    this.isRecording = false;

    if (this.samplingInterval !== null) {
      clearInterval(this.samplingInterval);
      this.samplingInterval = null;
    }

    console.log(`[StreamWaveformGenerator] Stopped. Total samples: ${this.samples.length}`);
  }

  /**
   * Reset the generator for a new recording
   */
  reset(): void {
    this.stop();
    this.samples = [];
    console.log('[StreamWaveformGenerator] Reset');
  }

  /**
   * Cleanup and release resources
   */
  destroy(): void {
    this.stop();

    if (this.source) {
      this.source.disconnect();
      this.source = null;
    }

    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }

    if (this.audioContext) {
      this.audioContext.close();
      this.audioContext = null;
    }

    this.samples = [];
    console.log('[StreamWaveformGenerator] Destroyed');
  }
}

/**
 * Helper function to normalize waveform data to 0-1 range
 */
export function normalizeWaveform(samples: number[]): number[] {
  if (samples.length === 0) return [];

  const max = Math.max(...samples);
  if (max === 0) return samples.map(() => 0);

  return samples.map(sample => sample / max);
}

/**
 * Helper function to downsample waveform for display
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
