/**
 * WebRTC Reconnection Manager
 *
 * Handles automatic reconnection for WebRTC streams when network issues occur.
 * Like Zoom/Meet, this ensures:
 * - Automatic reconnection on network drop
 * - Exponential backoff for retries
 * - Connection quality monitoring
 * - User notifications about connection state
 */

import { WebRTCStreamManager, WebRTCPlayer, StreamConfig } from './WebRTCStreamManager';

export type ConnectionState =
  | 'connected'
  | 'connecting'
  | 'reconnecting'
  | 'disconnected'
  | 'failed';

export type ConnectionQuality = 'excellent' | 'good' | 'poor' | 'disconnected';

interface ReconnectionConfig {
  maxRetries: number;
  initialDelayMs: number;
  maxDelayMs: number;
  backoffMultiplier: number;
}

const DEFAULT_RECONNECTION_CONFIG: ReconnectionConfig = {
  maxRetries: 10,
  initialDelayMs: 1000,
  maxDelayMs: 30000,
  backoffMultiplier: 2,
};

export class WebRTCReconnectionManager {
  private streamManager: WebRTCStreamManager;
  private streamConfig: StreamConfig | null = null;
  private connectionState: ConnectionState = 'disconnected';
  private reconnectionAttempts = 0;
  private reconnectionTimer: NodeJS.Timeout | null = null;
  private config: ReconnectionConfig;

  // Callbacks
  private onStateChangeCallback: ((state: ConnectionState) => void) | null = null;
  private onQualityChangeCallback: ((quality: ConnectionQuality) => void) | null = null;
  private onReconnectingCallback: ((attempt: number, maxAttempts: number) => void) | null = null;
  private onStreamReplacedCallback: ((newStream: MediaStream) => void) | null = null; // ✅ FIX #3

  // Connection monitoring
  private monitoringInterval: NodeJS.Timeout | null = null;
  private lastBytesReceived = 0;
  private lastBytesSent = 0;

  constructor(config?: Partial<ReconnectionConfig>) {
    this.streamManager = new WebRTCStreamManager();
    this.config = { ...DEFAULT_RECONNECTION_CONFIG, ...config };

    // Register connection failure callback for immediate reconnection
    this.streamManager.onConnectionFailed(() => {
      console.warn('⚠️ [Reconnection] Connection failure detected via peer connection state change');
      this.handleConnectionFailure();
    });
  }

  /**
   * Start publishing with automatic reconnection
   */
  async startPublishing(config: StreamConfig): Promise<void> {
    this.streamConfig = config;
    await this.connect();
  }

  /**
   * Internal connection logic with retry handling
   */
  private async connect(): Promise<void> {
    if (!this.streamConfig) {
      throw new Error('Stream config not set');
    }

    // Track if this is a reconnection (not the initial connection)
    const isReconnection = this.reconnectionAttempts > 0;

    try {
      this.updateConnectionState('connecting');
      console.log('🔄 [Reconnection] Attempting to connect...');

      await this.streamManager.startPublishing(this.streamConfig);

      // Connection successful
      this.reconnectionAttempts = 0;
      this.updateConnectionState('connected');
      console.log('✅ [Reconnection] Connected successfully');

      // ✅ FIX #3: Notify about stream replacement after reconnection
      if (isReconnection && this.onStreamReplacedCallback) {
        const newStream = this.streamManager.getLocalStream();
        if (newStream) {
          console.log('🎥 [Reconnection] Notifying about stream replacement after reconnection');
          this.onStreamReplacedCallback(newStream);
        }
      }

      // Start monitoring connection quality
      this.startMonitoring();
    } catch (error) {
      console.error('❌ [Reconnection] Connection failed:', error);

      // Don't retry if connection was intentionally aborted (user left, component unmounted, etc.)
      if (error instanceof Error && error.message === 'Connection aborted') {
        console.log('⏹️ [Reconnection] Connection aborted - not retrying');
        this.updateConnectionState('disconnected');
        return;
      }

      this.handleConnectionFailure();
    }
  }

  /**
   * Handle connection failure and attempt reconnection
   */
  private handleConnectionFailure(): void {
    // Guard: Don't trigger multiple concurrent reconnection attempts
    if (this.connectionState === 'reconnecting') {
      console.log('⏳ [Reconnection] Already reconnecting, skipping duplicate trigger');
      return;
    }

    this.stopMonitoring();

    if (this.reconnectionAttempts >= this.config.maxRetries) {
      console.error('❌ [Reconnection] Max reconnection attempts reached');
      this.updateConnectionState('failed');
      return;
    }

    this.reconnectionAttempts++;
    this.updateConnectionState('reconnecting');

    // Calculate delay with exponential backoff
    const delay = Math.min(
      this.config.initialDelayMs * Math.pow(this.config.backoffMultiplier, this.reconnectionAttempts - 1),
      this.config.maxDelayMs
    );

    console.log(`🔄 [Reconnection] Retrying in ${delay}ms (attempt ${this.reconnectionAttempts}/${this.config.maxRetries})`);

    if (this.onReconnectingCallback) {
      this.onReconnectingCallback(this.reconnectionAttempts, this.config.maxRetries);
    }

    // Schedule reconnection
    this.reconnectionTimer = setTimeout(() => {
      this.connect();
    }, delay);
  }

  /**
   * Monitor connection quality
   */
  private startMonitoring(): void {
    this.monitoringInterval = setInterval(() => {
      this.checkConnectionQuality();
    }, 3000); // Check every 3 seconds
  }

  /**
   * Stop monitoring
   */
  private stopMonitoring(): void {
    if (this.monitoringInterval) {
      clearInterval(this.monitoringInterval);
      this.monitoringInterval = null;
    }
  }

  /**
   * Check connection quality and detect network issues
   */
  private async checkConnectionQuality(): Promise<void> {
    if (!this.streamManager.isActive()) {
      console.warn('⚠️ [Reconnection] Connection lost, triggering reconnection');
      this.handleConnectionFailure();
      return;
    }

    // TODO: Get WebRTC stats for more detailed quality monitoring
    // For now, just check if stream is active
    const quality: ConnectionQuality = 'good';

    if (this.onQualityChangeCallback) {
      this.onQualityChangeCallback(quality);
    }
  }

  /**
   * Stop publishing and cleanup
   * @param stopTracks - If true, also stop the media tracks (camera/mic). Default false to support React remounting.
   */
  stopPublishing(stopTracks: boolean = false): void {
    console.log('⏹️ [Reconnection] Stopping publishing', { stopTracks });

    // Clear reconnection timer
    if (this.reconnectionTimer) {
      clearTimeout(this.reconnectionTimer);
      this.reconnectionTimer = null;
    }

    // Stop monitoring
    this.stopMonitoring();

    // Stop stream (pass through stopTracks parameter)
    this.streamManager.stopPublishing(stopTracks);

    // Reset state
    this.updateConnectionState('disconnected');
    this.reconnectionAttempts = 0;
    this.streamConfig = null;
  }

  /**
   * Update connection state and notify listeners
   */
  private updateConnectionState(state: ConnectionState): void {
    if (this.connectionState === state) return;

    console.log(`🔌 [Reconnection] State: ${this.connectionState} → ${state}`);
    this.connectionState = state;

    if (this.onStateChangeCallback) {
      this.onStateChangeCallback(state);
    }
  }

  /**
   * Toggle camera
   */
  async toggleCamera(enabled: boolean): Promise<void> {
    await this.streamManager.toggleCamera(enabled);
    if (this.streamConfig) {
      this.streamConfig.cameraEnabled = enabled;
    }
  }

  /**
   * Toggle microphone
   */
  async toggleMicrophone(enabled: boolean): Promise<void> {
    await this.streamManager.toggleMicrophone(enabled);
    if (this.streamConfig) {
      this.streamConfig.micEnabled = enabled;
    }
  }

  /**
   * Get local preview stream
   */
  getLocalStream(): MediaStream | null {
    return this.streamManager.getLocalStream();
  }

  /**
   * Get current connection state
   */
  getConnectionState(): ConnectionState {
    return this.connectionState;
  }

  /**
   * Get stream path
   */
  getStreamPath(): string | null {
    return this.streamManager.getStreamPath();
  }

  /**
   * Set callback for connection state changes
   */
  onStateChange(callback: (state: ConnectionState) => void): void {
    this.onStateChangeCallback = callback;
  }

  /**
   * Set callback for connection quality changes
   */
  onQualityChange(callback: (quality: ConnectionQuality) => void): void {
    this.onQualityChangeCallback = callback;
  }

  /**
   * Set callback for reconnection attempts
   */
  onReconnecting(callback: (attempt: number, maxAttempts: number) => void): void {
    this.onReconnectingCallback = callback;
  }

  /**
   * ✅ FIX #3: Set callback for stream replacement after reconnection
   * This allows the recording system to update the MediaRecorder with the new stream
   */
  onStreamReplaced(callback: (newStream: MediaStream) => void): void {
    this.onStreamReplacedCallback = callback;
  }

  /**
   * Manually trigger reconnection
   */
  async reconnect(): Promise<void> {
    console.log('🔄 [Reconnection] Manual reconnection triggered');
    this.streamManager.stopPublishing();
    this.reconnectionAttempts = 0;
    await this.connect();
  }

}

/**
 * WebRTC Player with automatic reconnection
 */
export class WebRTCPlayerWithReconnection {
  private player: WebRTCPlayer;
  private streamPath: string;
  private connectionState: ConnectionState = 'disconnected';
  private reconnectionAttempts = 0;
  private reconnectionTimer: NodeJS.Timeout | null = null;
  private config: ReconnectionConfig;

  private onStateChangeCallback: ((state: ConnectionState) => void) | null = null;
  private onStreamCallback: ((stream: MediaStream) => void) | null = null;

  constructor(streamPath: string, config?: Partial<ReconnectionConfig>) {
    this.streamPath = streamPath;
    this.player = new WebRTCPlayer(streamPath);
    this.config = { ...DEFAULT_RECONNECTION_CONFIG, ...config };

    // Set up stream callback
    this.player.onStream((stream) => {
      if (this.onStreamCallback) {
        this.onStreamCallback(stream);
      }
    });

    // Register connection failure callback for immediate reconnection
    this.player.onConnectionFailed(() => {
      console.warn('⚠️ [Player Reconnection] Connection failure detected via peer connection state change');
      this.handleConnectionFailure();
    });
  }

  /**
   * Start playing with automatic reconnection
   */
  async startPlaying(): Promise<void> {
    await this.connect();
  }

  /**
   * Internal connection logic
   */
  private async connect(): Promise<void> {
    try {
      this.updateConnectionState('connecting');
      console.log(`🔄 [Player Reconnection] Attempting to connect to ${this.streamPath}...`);

      // ✅ FIX: Stop old connection first to ensure clean state
      // This prevents reusing the same MediaStream object which causes React to not detect changes
      if (this.reconnectionAttempts > 0) {
        console.log('🔄 [Player Reconnection] Stopping old connection before reconnecting...');
        this.player.stopPlaying();
      }

      await this.player.startPlaying();

      // Connection successful
      this.reconnectionAttempts = 0;
      this.updateConnectionState('connected');
      console.log('✅ [Player Reconnection] Connected successfully');
    } catch (error) {
      console.error('❌ [Player Reconnection] Connection failed:', error);
      this.handleConnectionFailure();
    }
  }

  /**
   * Handle connection failure
   */
  private handleConnectionFailure(): void {
    // Guard: Don't trigger multiple concurrent reconnection attempts
    if (this.connectionState === 'reconnecting') {
      console.log('⏳ [Player Reconnection] Already reconnecting, skipping duplicate trigger');
      return;
    }

    if (this.reconnectionAttempts >= this.config.maxRetries) {
      console.error('❌ [Player Reconnection] Max reconnection attempts reached');
      this.updateConnectionState('failed');
      return;
    }

    this.reconnectionAttempts++;
    this.updateConnectionState('reconnecting');

    const delay = Math.min(
      this.config.initialDelayMs * Math.pow(this.config.backoffMultiplier, this.reconnectionAttempts - 1),
      this.config.maxDelayMs
    );

    console.log(`🔄 [Player Reconnection] Retrying in ${delay}ms (attempt ${this.reconnectionAttempts}/${this.config.maxRetries})`);

    this.reconnectionTimer = setTimeout(() => {
      this.connect();
    }, delay);
  }

  /**
   * Stop playing
   */
  stopPlaying(): void {
    if (this.reconnectionTimer) {
      clearTimeout(this.reconnectionTimer);
      this.reconnectionTimer = null;
    }

    this.player.stopPlaying();
    this.updateConnectionState('disconnected');
    this.reconnectionAttempts = 0;
  }

  /**
   * Update connection state
   */
  private updateConnectionState(state: ConnectionState): void {
    if (this.connectionState === state) return;

    console.log(`🔌 [Player Reconnection] State: ${this.connectionState} → ${state}`);
    this.connectionState = state;

    if (this.onStateChangeCallback) {
      this.onStateChangeCallback(state);
    }
  }

  /**
   * Set stream callback
   */
  onStream(callback: (stream: MediaStream) => void): void {
    this.onStreamCallback = callback;
  }

  /**
   * Set state change callback
   */
  onStateChange(callback: (state: ConnectionState) => void): void {
    this.onStateChangeCallback = callback;
  }

  /**
   * Get connection state
   */
  getConnectionState(): ConnectionState {
    return this.connectionState;
  }

  /**
   * Get stream
   */
  getStream(): MediaStream | null {
    return this.player.getStream();
  }
}
