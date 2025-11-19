/**
 * AudioLevelDetector.ts
 *
 * Real-time audio level monitoring with Voice Activity Detection (VAD)
 * Used for speaker highlighting in multi-participant sessions
 *
 * Features:
 * - Web Audio API integration
 * - RMS (Root Mean Square) calculation for accurate volume
 * - Voice Activity Detection (VAD) algorithm
 * - Active speaker determination
 * - Noise gate to filter background noise
 *
 * Based on Discord/Zoom speaker detection patterns
 */

export interface AudioLevelConfig {
  fftSize?: number;                       // FFT size for frequency analysis (default: 2048)
  smoothingTimeConstant?: number;         // Smoothing for frequency data (default: 0.8)
  updateInterval?: number;                // How often to check levels in ms (default: 100)

  // VAD thresholds
  speakingThreshold?: number;             // Volume threshold for "speaking" (0-1, default: 0.02)
  silenceThreshold?: number;              // Volume threshold for "silence" (0-1, default: 0.01)
  noiseGateThreshold?: number;            // Minimum volume to register (0-1, default: 0.005)

  // Hysteresis to prevent flapping
  speakingConsecutiveFrames?: number;     // Frames above threshold before "speaking" (default: 3)
  silenceConsecutiveFrames?: number;      // Frames below threshold before "silent" (default: 5)

  onLevelUpdate?: (level: number) => void;
  onSpeakingStart?: () => void;
  onSpeakingStop?: () => void;
}

interface ResolvedAudioLevelConfig {
  fftSize: number;
  smoothingTimeConstant: number;
  updateInterval: number;
  speakingThreshold: number;
  silenceThreshold: number;
  noiseGateThreshold: number;
  speakingConsecutiveFrames: number;
  silenceConsecutiveFrames: number;
  onLevelUpdate?: (level: number) => void;
  onSpeakingStart?: () => void;
  onSpeakingStop?: () => void;
}

export interface AudioLevel {
  rms: number;              // Root Mean Square volume (0-1)
  peak: number;             // Peak volume (0-1)
  isSpeaking: boolean;      // Is currently speaking
  timestamp: number;        // When measured
}

/**
 * AudioLevelDetector
 *
 * Monitors audio stream and detects voice activity
 */
export class AudioLevelDetector {
  private audioContext: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private mediaStreamSource: MediaStreamAudioSourceNode | null = null;
  private stream: MediaStream | null = null;

  private config: ResolvedAudioLevelConfig;
  private updateIntervalId: NodeJS.Timeout | null = null;

  // Audio data buffers
  private dataArray: Uint8Array | null = null;
  private floatDataArray: Float32Array | null = null;

  // State tracking
  private currentLevel: AudioLevel = {
    rms: 0,
    peak: 0,
    isSpeaking: false,
    timestamp: 0
  };

  // Hysteresis counters
  private consecutiveSpeakingFrames = 0;
  private consecutiveSilenceFrames = 0;

  // History for smoothing
  private levelHistory: number[] = [];
  private readonly HISTORY_SIZE = 5;

  constructor(config?: Partial<AudioLevelConfig>) {
    this.config = {
      fftSize: config?.fftSize ?? 2048,
      smoothingTimeConstant: config?.smoothingTimeConstant ?? 0.8,
      updateInterval: config?.updateInterval ?? 100, // Check every 100ms
      speakingThreshold: config?.speakingThreshold ?? 0.02,
      silenceThreshold: config?.silenceThreshold ?? 0.01,
      noiseGateThreshold: config?.noiseGateThreshold ?? 0.005,
      speakingConsecutiveFrames: config?.speakingConsecutiveFrames ?? 3,
      silenceConsecutiveFrames: config?.silenceConsecutiveFrames ?? 5,
      onLevelUpdate: config?.onLevelUpdate,
      onSpeakingStart: config?.onSpeakingStart,
      onSpeakingStop: config?.onSpeakingStop
    };

    console.log('[AudioLevelDetector] Initialized:', this.config);
  }

  /**
   * Start monitoring audio stream
   */
  start(stream: MediaStream): void {
    if (this.audioContext) {
      console.warn('[AudioLevelDetector] Already monitoring, stopping previous stream');
      this.stop();
    }

    this.stream = stream;

    // Check if stream has audio tracks
    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length === 0) {
      console.warn('[AudioLevelDetector] Stream has no audio tracks');
      return;
    }

    console.log('[AudioLevelDetector] Starting monitoring:', {
      audioTracks: audioTracks.length,
      trackLabel: audioTracks[0]?.label
    });

    try {
      // Create Audio Context
      this.audioContext = new AudioContext();

      // Create analyser node
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = this.config.fftSize;
      this.analyser.smoothingTimeConstant = this.config.smoothingTimeConstant;

      // Create buffer for audio data
      const bufferLength = this.analyser.frequencyBinCount;
      this.dataArray = new Uint8Array(bufferLength);
      this.floatDataArray = new Float32Array(bufferLength);

      // Connect stream to analyser
      this.mediaStreamSource = this.audioContext.createMediaStreamSource(stream);
      this.mediaStreamSource.connect(this.analyser);

      // Don't connect to destination (we don't want to play the audio)
      // this.analyser.connect(this.audioContext.destination);

      // Start monitoring
      this.startMonitoring();

      console.log('[AudioLevelDetector] ✅ Monitoring started');
    } catch (error) {
      console.error('[AudioLevelDetector] Failed to start monitoring:', error);
      this.cleanup();
    }
  }

  /**
   * Stop monitoring
   */
  stop(): void {
    console.log('[AudioLevelDetector] Stopping monitoring');
    this.stopMonitoring();
    this.cleanup();
  }

  /**
   * Start the monitoring interval
   */
  private startMonitoring(): void {
    if (this.updateIntervalId) {
      clearInterval(this.updateIntervalId);
    }

    this.updateIntervalId = setInterval(() => {
      this.updateLevel();
    }, this.config.updateInterval);
  }

  /**
   * Stop the monitoring interval
   */
  private stopMonitoring(): void {
    if (this.updateIntervalId) {
      clearInterval(this.updateIntervalId);
      this.updateIntervalId = null;
    }
  }

  /**
   * Update audio level (called on interval)
   */
  private updateLevel(): void {
    if (!this.analyser || !this.floatDataArray) return;

    // Get time domain data (waveform)
    this.analyser.getFloatTimeDomainData(this.floatDataArray as any);

    // Calculate RMS (Root Mean Square) - most accurate volume measure
    let sum = 0;
    let peak = 0;

    for (let i = 0; i < this.floatDataArray.length; i++) {
      const value = Math.abs(this.floatDataArray[i]);
      sum += value * value;
      peak = Math.max(peak, value);
    }

    const rms = Math.sqrt(sum / this.floatDataArray.length);

    // Apply noise gate (filter out very quiet sounds)
    const gatedRms = rms < this.config.noiseGateThreshold ? 0 : rms;

    // Add to history for smoothing
    this.levelHistory.push(gatedRms);
    if (this.levelHistory.length > this.HISTORY_SIZE) {
      this.levelHistory.shift();
    }

    // Calculate smoothed level (average of recent samples)
    const smoothedRms = this.levelHistory.reduce((a, b) => a + b, 0) / this.levelHistory.length;

    // Determine if speaking (with hysteresis to prevent flapping)
    const wasSpeaking = this.currentLevel.isSpeaking;
    let isSpeaking = wasSpeaking;

    if (smoothedRms >= this.config.speakingThreshold) {
      // Volume is high enough to be speaking
      this.consecutiveSpeakingFrames++;
      this.consecutiveSilenceFrames = 0;

      // Need N consecutive frames above threshold before marking as speaking
      if (this.consecutiveSpeakingFrames >= this.config.speakingConsecutiveFrames) {
        isSpeaking = true;
      }
    } else if (smoothedRms <= this.config.silenceThreshold) {
      // Volume is low enough to be silent
      this.consecutiveSilenceFrames++;
      this.consecutiveSpeakingFrames = 0;

      // Need N consecutive frames below threshold before marking as silent
      if (this.consecutiveSilenceFrames >= this.config.silenceConsecutiveFrames) {
        isSpeaking = false;
      }
    } else {
      // In between thresholds - maintain current state
      // This creates hysteresis to prevent rapid toggling
    }

    // Update current level
    this.currentLevel = {
      rms: smoothedRms,
      peak,
      isSpeaking,
      timestamp: Date.now()
    };

    // Callbacks
    if (this.config.onLevelUpdate) {
      this.config.onLevelUpdate(smoothedRms);
    }

    // Speaking state changed
    if (isSpeaking !== wasSpeaking) {
      if (isSpeaking) {
        console.log('[AudioLevelDetector] 🎤 Speaking started (level:', smoothedRms.toFixed(3), ')');
        if (this.config.onSpeakingStart) {
          this.config.onSpeakingStart();
        }
      } else {
        console.log('[AudioLevelDetector] 🔇 Speaking stopped');
        if (this.config.onSpeakingStop) {
          this.config.onSpeakingStop();
        }
      }
    }
  }

  /**
   * Get current audio level
   */
  getCurrentLevel(): AudioLevel {
    return { ...this.currentLevel };
  }

  /**
   * Get current RMS level (0-1)
   */
  getRMS(): number {
    return this.currentLevel.rms;
  }

  /**
   * Get current peak level (0-1)
   */
  getPeak(): number {
    return this.currentLevel.peak;
  }

  /**
   * Check if currently speaking
   */
  isSpeaking(): boolean {
    return this.currentLevel.isSpeaking;
  }

  /**
   * Get visual volume indicator (0-10 bars like UI meter)
   */
  getVolumeBars(): number {
    const rms = this.currentLevel.rms;

    // Map 0-1 RMS to 0-10 bars (logarithmic scale feels more natural)
    // Typical speaking is 0.01-0.1, so we scale accordingly
    if (rms < 0.005) return 0;
    if (rms < 0.01) return 1;
    if (rms < 0.02) return 2;
    if (rms < 0.03) return 3;
    if (rms < 0.05) return 4;
    if (rms < 0.07) return 5;
    if (rms < 0.10) return 6;
    if (rms < 0.15) return 7;
    if (rms < 0.25) return 8;
    if (rms < 0.40) return 9;
    return 10;
  }

  /**
   * Adjust sensitivity (change speaking threshold)
   */
  setSensitivity(sensitivity: 'low' | 'medium' | 'high'): void {
    switch (sensitivity) {
      case 'low':
        this.config.speakingThreshold = 0.05;  // Need to speak louder
        this.config.silenceThreshold = 0.03;
        break;
      case 'medium':
        this.config.speakingThreshold = 0.02;  // Default
        this.config.silenceThreshold = 0.01;
        break;
      case 'high':
        this.config.speakingThreshold = 0.01;  // Picks up quieter sounds
        this.config.silenceThreshold = 0.005;
        break;
    }

    console.log(`[AudioLevelDetector] Sensitivity set to ${sensitivity}:`, {
      speakingThreshold: this.config.speakingThreshold,
      silenceThreshold: this.config.silenceThreshold
    });
  }

  /**
   * Cleanup resources
   */
  private cleanup(): void {
    if (this.mediaStreamSource) {
      this.mediaStreamSource.disconnect();
      this.mediaStreamSource = null;
    }

    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }

    if (this.audioContext) {
      this.audioContext.close();
      this.audioContext = null;
    }

    this.dataArray = null;
    this.floatDataArray = null;
    this.stream = null;
    this.levelHistory = [];
    this.consecutiveSpeakingFrames = 0;
    this.consecutiveSilenceFrames = 0;

    console.log('[AudioLevelDetector] ✅ Cleaned up');
  }

  /**
   * Debug: Print current state
   */
  printState(): void {
    const level = this.currentLevel;
    console.log('=== Audio Level State ===');
    console.log(`RMS: ${level.rms.toFixed(4)}`);
    console.log(`Peak: ${level.peak.toFixed(4)}`);
    console.log(`Speaking: ${level.isSpeaking ? 'YES' : 'NO'}`);
    console.log(`Bars: ${this.getVolumeBars()}/10`);
    console.log(`Consecutive speaking frames: ${this.consecutiveSpeakingFrames}`);
    console.log(`Consecutive silence frames: ${this.consecutiveSilenceFrames}`);
    console.log('=========================');
  }
}

/**
 * Multi-participant audio level detector
 * Manages multiple AudioLevelDetectors and determines active speaker
 */
export class MultiParticipantAudioDetector {
  private detectors: Map<string, AudioLevelDetector> = new Map();
  private activeSpeaker: string | null = null;
  private onActiveSpeakerChange?: (userId: string | null, level: number) => void;

  constructor(config?: {
    onActiveSpeakerChange?: (userId: string | null, level: number) => void;
  }) {
    this.onActiveSpeakerChange = config?.onActiveSpeakerChange;
  }

  /**
   * Add participant to monitor
   */
  addParticipant(userId: string, stream: MediaStream): void {
    if (this.detectors.has(userId)) {
      console.warn(`[MultiAudioDetector] Participant ${userId} already exists`);
      return;
    }

    const detector = new AudioLevelDetector({
      onSpeakingStart: () => {
        this.handleSpeakingChange(userId, true);
      },
      onSpeakingStop: () => {
        this.handleSpeakingChange(userId, false);
      }
    });

    detector.start(stream);
    this.detectors.set(userId, detector);

    console.log(`[MultiAudioDetector] Added participant: ${userId}`);
  }

  /**
   * Remove participant
   */
  removeParticipant(userId: string): void {
    const detector = this.detectors.get(userId);
    if (detector) {
      detector.stop();
      this.detectors.delete(userId);

      if (this.activeSpeaker === userId) {
        this.activeSpeaker = null;
        if (this.onActiveSpeakerChange) {
          this.onActiveSpeakerChange(null, 0);
        }
      }

      console.log(`[MultiAudioDetector] Removed participant: ${userId}`);
    }
  }

  /**
   * Handle speaking state change
   */
  private handleSpeakingChange(userId: string, isSpeaking: boolean): void {
    if (isSpeaking) {
      // New speaker - make them active if no one else is speaking or they're louder
      const currentActiveSpeaker = this.detectors.get(this.activeSpeaker || '');
      const newSpeaker = this.detectors.get(userId);

      if (!currentActiveSpeaker || !currentActiveSpeaker.isSpeaking()) {
        // No active speaker, or active speaker stopped - make this user active
        this.setActiveSpeaker(userId);
      } else if (newSpeaker) {
        // Compare levels - louder speaker wins
        const currentLevel = currentActiveSpeaker.getRMS();
        const newLevel = newSpeaker.getRMS();

        if (newLevel > currentLevel * 1.2) { // 20% louder to prevent rapid switching
          this.setActiveSpeaker(userId);
        }
      }
    } else {
      // Speaker stopped - if they were active, find new active speaker
      if (this.activeSpeaker === userId) {
        this.findNewActiveSpeaker();
      }
    }
  }

  /**
   * Set active speaker
   */
  private setActiveSpeaker(userId: string): void {
    if (this.activeSpeaker === userId) return;

    this.activeSpeaker = userId;
    const detector = this.detectors.get(userId);
    const level = detector?.getRMS() || 0;

    console.log(`[MultiAudioDetector] 🎤 Active speaker: ${userId} (level: ${level.toFixed(3)})`);

    if (this.onActiveSpeakerChange) {
      this.onActiveSpeakerChange(userId, level);
    }
  }

  /**
   * Find new active speaker from currently speaking participants
   */
  private findNewActiveSpeaker(): void {
    let loudestUserId: string | null = null;
    let loudestLevel = 0;

    for (const [userId, detector] of this.detectors) {
      if (detector.isSpeaking()) {
        const level = detector.getRMS();
        if (level > loudestLevel) {
          loudestLevel = level;
          loudestUserId = userId;
        }
      }
    }

    if (loudestUserId) {
      this.setActiveSpeaker(loudestUserId);
    } else {
      // No one speaking
      this.activeSpeaker = null;
      if (this.onActiveSpeakerChange) {
        this.onActiveSpeakerChange(null, 0);
      }
    }
  }

  /**
   * Get active speaker
   */
  getActiveSpeaker(): string | null {
    return this.activeSpeaker;
  }

  /**
   * Get all speaking participants
   */
  getSpeakingParticipants(): string[] {
    const speaking: string[] = [];

    for (const [userId, detector] of this.detectors) {
      if (detector.isSpeaking()) {
        speaking.push(userId);
      }
    }

    return speaking;
  }

  /**
   * Get audio level for participant
   */
  getParticipantLevel(userId: string): number {
    const detector = this.detectors.get(userId);
    return detector?.getRMS() || 0;
  }

  /**
   * Stop all monitoring
   */
  stopAll(): void {
    for (const [userId, detector] of this.detectors) {
      detector.stop();
    }
    this.detectors.clear();
    this.activeSpeaker = null;
    console.log('[MultiAudioDetector] Stopped all monitoring');
  }
}
