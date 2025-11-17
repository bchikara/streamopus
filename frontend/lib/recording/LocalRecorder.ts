import { RecordingQualitySettings, RecordingChunk } from '@/contexts/RecordingContext';
import { StreamWaveformGenerator, WaveformChunk as WaveformChunkData } from './StreamWaveformGenerator';

// Quality presets mapping
const VIDEO_QUALITY_BITRATES = {
  '480p': 500_000,    // 0.5 Mbps
  '720p': 2_500_000,  // 2.5 Mbps
  '1080p': 5_000_000, // 5 Mbps
  '4k': 20_000_000,   // 20 Mbps
};

const AUDIO_QUALITY_BITRATES = {
  voice: 64_000,      // 64 kbps
  high: 192_000,      // 192 kbps
  maximum: 320_000,   // 320 kbps
  lossless: 1_500_000, // 1.5 Mbps
};

export interface RecorderOptions {
  stream: MediaStream;
  participantId: string;
  streamType: 'camera' | 'screen' | 'audio';
  qualitySettings: RecordingQualitySettings;
  onChunk: (chunk: RecordingChunk) => Promise<void>; // ✅ Changed to Promise<void>
  onError?: (error: Error) => void;
  sourceStartOffset?: number; // ✅ NEW: When this source started relative to recording start (ms)
  recordingId?: string; // ✅ NEW: Recording ID for waveform upload
  sourceId?: string; // ✅ NEW: Unique source identifier (e.g., "audio-1", "camera-1")
  sourceName?: string; // ✅ NEW: Source name for waveform (e.g., "Built-in Microphone")
  enableWaveform?: boolean; // ✅ NEW: Enable real-time waveform generation (default: true for audio)
}

export class LocalRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private stream: MediaStream;
  private participantId: string;
  private streamType: 'camera' | 'screen' | 'audio';
  private qualitySettings: RecordingQualitySettings;
  private onChunk: (chunk: RecordingChunk) => Promise<void>;
  private onError?: (error: Error) => void;
  private chunkIndex: number = 0;
  private stopResolve: (() => void) | null = null; // For waiting on onstop
  private pendingChunkPromises: Promise<void>[] = []; // ✅ Track async chunk handling
  private sourceStartOffset: number; // ✅ NEW: When this source started (ms from recording start)
  private waveformGenerator: StreamWaveformGenerator | null = null; // ✅ NEW: Real-time waveform generation
  private recordingId: string | null = null; // ✅ NEW: Recording ID for waveform upload
  private sourceId: string | null = null; // ✅ NEW: Unique source ID (e.g., "audio-1", "camera-1")
  private sourceName: string | null = null; // ✅ NEW: Source name for waveform

  constructor(options: RecorderOptions) {
    this.stream = options.stream;
    this.participantId = options.participantId;
    this.streamType = options.streamType;
    this.qualitySettings = options.qualitySettings;
    this.onChunk = options.onChunk;
    this.onError = options.onError;
    this.sourceStartOffset = options.sourceStartOffset ?? 0; // ✅ Default to 0 if not provided
    this.recordingId = options.recordingId ?? null; // ✅ Store recording ID for waveform upload
    this.sourceId = options.sourceId ?? null; // ✅ Store source ID for waveform matching
    this.sourceName = options.sourceName ?? null; // ✅ Store source name for waveform

    // ✅ Initialize waveform generator for audio streams (or if explicitly enabled)
    const enableWaveform = options.enableWaveform ?? (this.streamType === 'audio');
    console.log(`[LocalRecorder] Constructor: streamType=${this.streamType}, enableWaveform=${enableWaveform}, recordingId=${this.recordingId}, sourceId=${this.sourceId}`);

    if (enableWaveform && this.recordingId) {
      // 10 samples per second, 10-second chunks
      this.waveformGenerator = new StreamWaveformGenerator(10, 10000);
      console.log(`[LocalRecorder] ✅ Waveform generation ENABLED for ${this.streamType} (${this.sourceName || 'unknown'})`);
    } else {
      console.log(`[LocalRecorder] ❌ Waveform generation DISABLED for ${this.streamType} - enableWaveform=${enableWaveform}, recordingId=${!!this.recordingId}`);
    }
  }

  /**
   * Get MediaRecorder options based on quality settings
   */
  private getRecorderOptions(): MediaRecorderOptions {
    const { videoQuality, audioQuality } = this.qualitySettings;

    // For audio-only streams
    if (this.streamType === 'audio') {
      return {
        mimeType: this.getSupportedMimeType('audio'),
        audioBitsPerSecond: AUDIO_QUALITY_BITRATES[audioQuality],
      };
    }

    // For video streams (camera or screen)
    const videoBitrate = VIDEO_QUALITY_BITRATES[videoQuality];
    const audioBitrate = AUDIO_QUALITY_BITRATES[audioQuality];

    return {
      mimeType: this.getSupportedMimeType('video'),
      videoBitsPerSecond: videoBitrate,
      audioBitsPerSecond: audioBitrate,
    };
  }

  /**
   * Get supported MIME type for recording
   */
  private getSupportedMimeType(type: 'video' | 'audio'): string {
    const videoTypes = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];

    const audioTypes = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus',
    ];

    const types = type === 'video' ? videoTypes : audioTypes;

    for (const mimeType of types) {
      if (MediaRecorder.isTypeSupported(mimeType)) {
        return mimeType;
      }
    }

    // Fallback
    return type === 'video' ? 'video/webm' : 'audio/webm';
  }

  /**
   * Start recording
   */
  async start(): Promise<void> {
    try {
      // ✅ Check stream state before creating MediaRecorder
      const tracks = this.stream.getTracks();
      const activeTracks = tracks.filter(track => track.readyState === 'live');

      console.log('[LocalRecorder] Stream state before recording:', {
        streamType: this.streamType,
        totalTracks: tracks.length,
        activeTracks: activeTracks.length,
        tracks: tracks.map(t => ({
          kind: t.kind,
          label: t.label,
          enabled: t.enabled,
          muted: t.muted,
          readyState: t.readyState
        }))
      });

      if (activeTracks.length === 0) {
        throw new Error(`Cannot start recording: No active tracks in ${this.streamType} stream`);
      }

      const options = this.getRecorderOptions();
      this.mediaRecorder = new MediaRecorder(this.stream, options);

      console.log('[LocalRecorder] Starting recorder:', {
        participantId: this.participantId,
        streamType: this.streamType,
        mimeType: options.mimeType,
        videoBitrate: options.videoBitsPerSecond,
        audioBitrate: options.audioBitsPerSecond,
      });

      // ✅ Start waveform generation from live stream
      if (this.waveformGenerator) {
        await this.waveformGenerator.start(this.stream);
        console.log('[LocalRecorder] ✅ Waveform generator started');
      }

      // Attach event handlers (handles permission monitoring, chunks, stop, errors)
      this.attachEventHandlers();

      // Start recording (create chunks every 10 seconds)
      this.mediaRecorder.start(10000); // 10-second chunks
    } catch (error) {
      console.error('[LocalRecorder] Failed to start recording:', error);
      throw error;
    }
  }

  /**
   * Stop recording - returns a promise that resolves when all chunks are emitted
   */
  async stop(): Promise<void> {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      console.log('[LocalRecorder] Stopping recorder');

      // Create a promise that resolves when onstop fires
      const stopPromise = new Promise<void>((resolve) => {
        this.stopResolve = resolve;
      });

      this.mediaRecorder.stop();

      // Wait for onstop event (which fires after final chunk is emitted)
      await stopPromise;
      console.log('[LocalRecorder] All chunks emitted');
    }

    // ✅ Stop and cleanup waveform generator
    if (this.waveformGenerator) {
      this.waveformGenerator.stop(); // Stop sampling first
      this.waveformGenerator.destroy(); // Then cleanup
      this.waveformGenerator = null;
      console.log('[LocalRecorder] Waveform generator stopped and destroyed');
    }
  }

  /**
   * Pause recording
   */
  pause(): void {
    try {
      if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
        console.log('[LocalRecorder] Pausing recorder:', {
          participantId: this.participantId,
          streamType: this.streamType,
        });
        this.mediaRecorder.pause();
      } else {
        console.warn('[LocalRecorder] Cannot pause - recorder not in recording state:', {
          state: this.mediaRecorder?.state,
          streamType: this.streamType,
        });
      }
    } catch (error) {
      console.error('[LocalRecorder] Failed to pause:', error);
      // Don't throw - pause failure shouldn't break the app
    }
  }

  /**
   * Resume recording
   */
  resume(): void {
    try {
      if (this.mediaRecorder && this.mediaRecorder.state === 'paused') {
        console.log('[LocalRecorder] Resuming recorder:', {
          participantId: this.participantId,
          streamType: this.streamType,
        });
        this.mediaRecorder.resume();
      } else {
        console.warn('[LocalRecorder] Cannot resume - recorder not in paused state:', {
          state: this.mediaRecorder?.state,
          streamType: this.streamType,
        });
      }
    } catch (error) {
      console.error('[LocalRecorder] Failed to resume:', error);
      // Don't throw - resume failure shouldn't break the app
    }
  }

  /**
   * Get current state
   */
  getState(): RecordingState {
    return this.mediaRecorder?.state || 'inactive';
  }

  /**
   * ✅ FIX #3: Replace the MediaStream being recorded (e.g., after WebRTC reconnection)
   * This prevents silent recordings when the stream is replaced during reconnection
   */
  replaceStream(newStream: MediaStream): void {
    console.log('[LocalRecorder] Replacing stream:', {
      participantId: this.participantId,
      streamType: this.streamType,
      oldStreamId: this.stream.id,
      newStreamId: newStream.id,
      recorderState: this.mediaRecorder?.state,
    });

    // Store the old stream
    const oldStream = this.stream;

    // Update the stream reference
    this.stream = newStream;

    // If recorder is active, we need to restart it with the new stream
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      const wasRecording = this.mediaRecorder.state === 'recording';

      console.log('[LocalRecorder] Recorder is active, restarting with new stream...');

      // Stop the current recorder
      this.mediaRecorder.stop();

      // Create a new MediaRecorder with the new stream
      const options = this.getRecorderOptions();
      this.mediaRecorder = new MediaRecorder(newStream, options);

      // Re-attach event handlers
      this.attachEventHandlers();

      // Start recording if it was previously recording
      if (wasRecording) {
        this.mediaRecorder.start(10000); // 10-second chunks
        console.log('[LocalRecorder] ✅ Recorder restarted with new stream');
      }
    }

    // Clean up old stream tracks
    oldStream.getTracks().forEach(track => {
      track.stop();
    });

    console.log('[LocalRecorder] ✅ Stream replaced successfully');
  }

  /**
   * Attach event handlers to MediaRecorder
   * (Extracted to avoid duplication in start() and replaceStream())
   */
  private attachEventHandlers(): void {
    if (!this.mediaRecorder) return;

    // ✅ FIX #11: Monitor stream tracks for permission revocation
    this.stream.getTracks().forEach(track => {
      track.addEventListener('ended', () => {
        console.error('[LocalRecorder] ⚠️  Track ended unexpectedly - possible permission revocation:', {
          participantId: this.participantId,
          streamType: this.streamType,
          trackKind: track.kind,
          trackLabel: track.label
        });
        this.handlePermissionLoss();
      });

      track.addEventListener('mute', () => {
        console.warn('[LocalRecorder] Track muted:', {
          participantId: this.participantId,
          streamType: this.streamType,
          trackKind: track.kind
        });
      });
    });

    // ✅ FIX #11: Monitor stream for becoming inactive
    this.stream.addEventListener('inactive', () => {
      console.error('[LocalRecorder] ⚠️  Stream became inactive');
      this.handleStreamInactive();
    });

    // Handle data available (chunks)
    this.mediaRecorder.ondataavailable = (event) => {
      console.log('🎯 [LocalRecorder] ondataavailable fired:', {
        streamType: this.streamType,
        hasData: !!event.data,
        dataSize: event.data?.size || 0,
      });

      if (event.data && event.data.size > 0) {
        console.log('📹 [LocalRecorder] ✅ Chunk received:', {
          size: event.data.size,
          streamType: this.streamType,
          participantId: this.participantId,
          chunkIndex: this.chunkIndex,
        });

        // Create chunk metadata
        const chunk: RecordingChunk = {
          id: `${this.participantId}_${this.streamType}_${this.chunkIndex}_${Date.now()}`,
          blob: event.data,
          timestamp: Date.now(),
          duration: 10000, // 10 seconds
          participantId: this.participantId,
          streamType: this.streamType,
          uploaded: false,
          chunkIndex: this.chunkIndex,
          sourceStartOffset: this.sourceStartOffset,
        };

        console.log('🔔 [LocalRecorder] Calling onChunk callback...');
        // ✅ Call onChunk and track the promise
        const chunkPromise = this.onChunk(chunk);
        this.pendingChunkPromises.push(chunkPromise);
        console.log('✅ [LocalRecorder] onChunk promise created and tracked');

        // ✅ Get waveform chunk from stream-based generator
        console.log(`[LocalRecorder] Chunk ${this.chunkIndex}: waveformGenerator exists? ${!!this.waveformGenerator}`);
        if (this.waveformGenerator) {
          const currentChunkIndex = this.chunkIndex; // Capture current index

          const waveformPromise = this.processWaveformChunk(currentChunkIndex).catch(err => {
            console.error(`[LocalRecorder] Waveform processing error for chunk ${currentChunkIndex}:`, err);
            // Don't throw - waveform generation failure shouldn't break recording
          });
          this.pendingChunkPromises.push(waveformPromise); // ✅ Track it!
        } else {
          console.log(`[LocalRecorder] Skipping waveform for chunk ${this.chunkIndex} (no generator)`);
        }

        this.chunkIndex++;

        console.log('[LocalRecorder] Chunk emitted:', {
          id: chunk.id,
          size: chunk.blob.size,
          index: this.chunkIndex,
          pendingPromises: this.pendingChunkPromises.length,
        });
      }
    };

    // Handle recording stop
    this.mediaRecorder.onstop = async () => {
      console.log('[LocalRecorder] Recorder stopped', {
        participantId: this.participantId,
        streamType: this.streamType,
        totalChunks: this.chunkIndex,
        pendingChunkPromises: this.pendingChunkPromises.length,
      });

      // ✅ CRITICAL: Wait for all pending chunk promises to complete
      if (this.pendingChunkPromises.length > 0) {
        console.log('[LocalRecorder] Waiting for', this.pendingChunkPromises.length, 'chunk promises to complete...');
        await Promise.all(this.pendingChunkPromises);
        console.log('[LocalRecorder] ✅ All chunk promises completed');
        this.pendingChunkPromises = [];
      }

      // Resolve the stop promise
      if (this.stopResolve) {
        this.stopResolve();
        this.stopResolve = null;
      }
    };

    // Handle errors
    this.mediaRecorder.onerror = (event: Event) => {
      const error = new Error(`MediaRecorder error: ${(event as ErrorEvent).message || 'Unknown error'}`)
      console.error('[LocalRecorder] Error:', error);
      this.onError?.(error);
    };
  }

  /**
   * ✅ Get waveform chunk from stream-based generator and upload to backend
   * @param chunkIndex - Recording chunk index
   */
  private async processWaveformChunk(chunkIndex: number): Promise<void> {
    if (!this.waveformGenerator || !this.recordingId) {
      return;
    }

    try {
      console.log(`[LocalRecorder] Getting waveform for chunk ${chunkIndex} from stream generator...`);

      // Get waveform samples captured during this chunk's time period
      const waveformChunk = this.waveformGenerator.getChunkWaveform(chunkIndex);

      if (!waveformChunk) {
        console.warn(`[LocalRecorder] No waveform data available for chunk ${chunkIndex} yet`);
        return;
      }

      console.log(`[LocalRecorder] Got waveform chunk ${waveformChunk.chunkIndex}: ${waveformChunk.samples.length} samples`);

      // Upload to backend
      await this.uploadWaveformChunk(waveformChunk);
    } catch (error) {
      console.error(`[LocalRecorder] Waveform processing error for chunk ${chunkIndex}:`, error);
      // Don't throw - waveform generation is optional
    }
  }

  /**
   * ✅ Upload waveform chunk to backend with retry logic
   */
  private async uploadWaveformChunk(waveformChunk: WaveformChunkData, retries = 3): Promise<void> {
    if (!this.recordingId) {
      console.warn('[LocalRecorder] Cannot upload waveform chunk - no recording ID');
      return;
    }

    const API_URL = process.env.NEXT_PUBLIC_API_URL || 'https://localhost:8000';

    // Map streamType to sourceType and generate sourceId
    const sourceType = this.streamType === 'screen' ? 'screen' :
                       this.streamType === 'camera' ? 'camera' : 'mic';
    const sourceId = this.sourceId || `${this.streamType}-1`; // Use provided sourceId or default

    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const response = await fetch(`${API_URL}/api/waveform-chunks/upload`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          credentials: 'include', // Include cookies for authentication
          body: JSON.stringify({
            tempRecordingId: this.recordingId,
            sourceId, // ✅ NEW: Unique source identifier
            sourceType,
            sourceName: this.sourceName || `${sourceType}`,
            chunkIndex: waveformChunk.chunkIndex,
            samples: waveformChunk.samples,
            timestamp: waveformChunk.timestamp,
          }),
        });

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`Upload failed (${response.status}): ${errorText}`);
        }

        const result = await response.json();
        console.log(`[LocalRecorder] ✅ Uploaded waveform chunk ${waveformChunk.chunkIndex} (${result.samplesCount} samples)`);
        return; // Success!

      } catch (error) {
        console.error(`[LocalRecorder] Waveform upload error (attempt ${attempt}/${retries}):`, error);

        if (attempt === retries) {
          console.error(`[LocalRecorder] Waveform upload failed after ${retries} attempts - giving up`);
          // Don't throw - waveform upload failure shouldn't break recording
          return;
        }

        // Exponential backoff before retry
        const backoffMs = 1000 * Math.pow(2, attempt - 1); // 1s, 2s, 4s
        console.log(`[LocalRecorder] Retrying in ${backoffMs}ms...`);
        await new Promise(resolve => setTimeout(resolve, backoffMs));
      }
    }
  }

  /**
   * Handle permission loss during recording
   */
  private handlePermissionLoss(): void {
    console.error('[LocalRecorder] ⚠️  Permission lost mid-recording - stopping recorder gracefully');

    // Stop recorder gracefully
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.stop();
    }

    // Notify user via callback
    this.onError?.(new Error(`Camera/microphone permission was revoked during recording. Recording for ${this.streamType} stream stopped.`));
  }

  /**
   * Handle stream becoming inactive during recording
   */
  private handleStreamInactive(): void {
    console.error('[LocalRecorder] ⚠️  Stream became inactive - stopping recorder gracefully');

    // Stop recorder gracefully
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.stop();
    }

    // Notify user via callback
    this.onError?.(new Error(`Media stream for ${this.streamType} became inactive. Recording stopped.`));
  }

  /**
   * Clean up
   */
  destroy(): void {
    console.log('[LocalRecorder] Destroying recorder');
    this.stop();
    this.mediaRecorder = null;
  }
}
