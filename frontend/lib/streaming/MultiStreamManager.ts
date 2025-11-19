/**
 * Multi-Stream Manager
 *
 * Manages multiple WebRTC streams per participant for scalable architecture:
 * - Camera Stream: Video + Mic audio
 * - Media Stream: Media audio (for host)
 * - Screen Stream: Screen share (future)
 *
 * Benefits:
 * - Respects MediaMTX 1v+1a limitation
 * - Clean separation of concerns
 * - Easy to add new stream types
 * - Independent lifecycle for each stream
 */

import { WebRTCStreamManager, StreamConfig } from './WebRTCStreamManager';
import { WebRTCReconnectionManager } from './WebRTCReconnectionManager';
import { publishingGuard } from './PublishingGuard';
import { StreamHealthMonitor } from '../recording/StreamHealthMonitor';

export type StreamType = 'camera' | 'media' | 'screen';

export interface MultiStreamConfig {
  sessionId: string;
  userId: string;
  userName: string;
  role: 'host' | 'guest';

  // Camera stream config
  cameraDeviceId?: string;
  micDeviceId?: string;
  cameraEnabled: boolean;
  micEnabled: boolean;
  backgroundEffect?: {
    type: 'blur' | 'image' | 'none';
    value?: string;
  };
}

export class MultiStreamManager {
  private streams: Map<StreamType, WebRTCReconnectionManager> = new Map();
  private config: MultiStreamConfig | null = null;
  private cameraStreamConfig: StreamConfig | null = null; // Store config for deferred publishing

  // ✅ Stream health monitoring and recording protection
  private healthMonitor: StreamHealthMonitor;
  private isRecording = false;

  constructor() {
    // Initialize health monitor
    this.healthMonitor = new StreamHealthMonitor({
      checkInterval: 1000,
      onIssueDetected: (issue) => {
        console.error('[MultiStream] Stream health issue:', issue);
        if (issue.severity === 'critical') {
          console.error('[MultiStream] CRITICAL ISSUE:', {
            code: issue.code,
            message: issue.message,
            streamType: issue.streamType,
            isRecording: this.isRecording
          });
        }
      },
      onHealthChange: (health) => {
        // ✅ FIXED: Only log health changes when there are issues (reduce console spam)
        if (!health.isHealthy) {
          console.warn('[MultiStream] Health changed:', {
            streamType: health.streamType,
            isHealthy: health.isHealthy,
            activeTracks: health.activeTracks,
            totalTracks: health.totalTracks,
            issues: health.issues
          });
        }
      }
    });

    // ✅ Listen for recording state changes from RecordingContext
    window.addEventListener('recording-state-change', ((event: CustomEvent) => {
      this.setRecordingState(event.detail.recording);
    }) as EventListener);
  }

  /**
   * Start camera stream (video + mic)
   * Only establishes WebRTC connection if camera OR mic is enabled
   */
  async startCameraStream(config: MultiStreamConfig): Promise<void> {
    this.config = config;

    console.log('📹 [MultiStream] Starting camera stream...');

    // Create stream config for camera
    const streamConfig: StreamConfig = {
      sessionId: config.sessionId,
      userId: config.userId,
      userName: config.userName,
      streamType: 'camera', // Add suffix to path
      cameraDeviceId: config.cameraDeviceId,
      micDeviceId: config.micDeviceId,
      cameraEnabled: config.cameraEnabled,
      micEnabled: config.micEnabled,
      backgroundEffect: config.backgroundEffect,
      alwaysRequestBothTracks: true, // Google Meet/Discord pattern
    };

    // Store config for later use
    this.cameraStreamConfig = streamConfig;

    // Check if we have any tracks to publish
    const hasTracks = config.cameraEnabled || config.micEnabled;

    if (!hasTracks) {
      console.warn('⚠️ [MultiStream] No tracks enabled - deferring WebRTC connection');
      console.log('📝 [MultiStream] Config stored - will connect when camera/mic is enabled');
      // Don't create manager or start publishing yet
      // User can still join the session via Socket.IO
      return;
    }

    console.log('📡 [MultiStream] Using Google Meet pattern - requesting both video+audio tracks');

    // ✅ Guard: Check if we can publish (prevents duplicate WHIP publishers)
    const streamPath = `studio_${config.sessionId}_${config.userId}_camera`;
    if (!publishingGuard.canPublish(streamPath)) {
      console.warn(`⚠️ [MultiStream] Cannot start camera stream - duplicate publisher detected for ${streamPath}`);
      throw new Error(`Camera publisher already exists for ${streamPath}`);
    }

    try {
      // Create reconnection manager for camera stream
      const manager = new WebRTCReconnectionManager();

      // Set up callbacks
      manager.onStateChange((state) => {
        console.log(`📹 [MultiStream] Camera stream state: ${state}`);
      });

      // Start publishing (has at least one track, but both will be requested)
      await manager.startPublishing(streamConfig);

      // ✅ Register publisher after successful start
      publishingGuard.registerPublisher(streamPath, `${config.userId}-camera`);

      // Store manager
      this.streams.set('camera', manager);

      // ✅ Register stream with health monitor
      const localStream = manager.getLocalStream();
      if (localStream) {
        this.healthMonitor.registerStream(localStream, 'camera');

        // Verify stream is healthy before proceeding
        if (!this.healthMonitor.areAllStreamsHealthy()) {
          console.warn('⚠️ [MultiStream] Camera stream failed health check');
        }
      }

      console.log('✅ [MultiStream] Camera stream started');
    } catch (error) {
      // Release guard on failure
      publishingGuard.unregisterPublisher(streamPath);
      throw error;
    }
  }

  /**
   * Start media audio stream (audio only)
   */
  async startMediaStream(audioTrack: MediaStreamTrack): Promise<void> {
    if (!this.config) {
      throw new Error('MultiStreamManager not initialized - call startCameraStream first');
    }

    console.log('🎵 [MultiStream] Starting media audio stream...');

    // ✅ Guard: Check if we can publish
    const streamPath = `studio_${this.config.sessionId}_${this.config.userId}_media`;
    if (!publishingGuard.canPublish(streamPath)) {
      console.warn(`⚠️ [MultiStream] Cannot start media stream - duplicate publisher detected for ${streamPath}`);
      throw new Error(`Media publisher already exists for ${streamPath}`);
    }

    try {
      // Create stream config for media audio
      const streamConfig: StreamConfig = {
        sessionId: this.config.sessionId,
        userId: this.config.userId,
        userName: this.config.userName,
        streamType: 'media', // Add suffix to path
        cameraEnabled: false,
        micEnabled: false,
        mediaAudioTrack: audioTrack, // Pass the audio track directly
      };

      // Create reconnection manager for media stream
      const manager = new WebRTCReconnectionManager();

      // Set up callbacks
      manager.onStateChange((state) => {
        console.log(`🎵 [MultiStream] Media stream state: ${state}`);
      });

      // Start publishing
      await manager.startPublishing(streamConfig);

      // ✅ Register publisher after successful start
      publishingGuard.registerPublisher(streamPath, `${this.config.userId}-media`);

      // Store manager
      this.streams.set('media', manager);

      console.log('✅ [MultiStream] Media audio stream started');
    } catch (error) {
      // Release guard on failure
      publishingGuard.unregisterPublisher(streamPath);
      throw error;
    }
  }

  /**
   * Start screen share stream (screen video + system audio)
   */
  async startScreenStream(screenStream: MediaStream): Promise<void> {
    if (!this.config) {
      throw new Error('MultiStreamManager not initialized - call startCameraStream first');
    }

    console.log('🖥️ [MultiStream] Starting screen share stream...');

    // Extract video and audio tracks from screen stream
    const videoTrack = screenStream.getVideoTracks()[0];
    const audioTracks = screenStream.getAudioTracks(); // May have 0 or 1 audio track

    if (!videoTrack) {
      throw new Error('Screen stream must have a video track');
    }

    console.log('🖥️ [MultiStream] Screen stream tracks:', {
      video: videoTrack.label,
      audio: audioTracks.length > 0 ? audioTracks[0].label : 'none',
      videoEnabled: videoTrack.enabled,
      audioEnabled: audioTracks.length > 0 ? audioTracks[0].enabled : false,
    });

    // ✅ Guard: Check if we can publish
    const streamPath = `studio_${this.config.sessionId}_${this.config.userId}_screen`;
    if (!publishingGuard.canPublish(streamPath)) {
      console.warn(`⚠️ [MultiStream] Cannot start screen stream - duplicate publisher detected for ${streamPath}`);
      throw new Error(`Screen publisher already exists for ${streamPath}`);
    }

    try {
      // Create stream config for screen share
      const streamConfig: StreamConfig = {
        sessionId: this.config.sessionId,
        userId: this.config.userId,
        userName: this.config.userName,
        streamType: 'screen', // Add suffix to path
        cameraEnabled: false,
        micEnabled: false,
        screenVideoTrack: videoTrack,
        screenAudioTrack: audioTracks.length > 0 ? audioTracks[0] : undefined,
      };

      // Create reconnection manager for screen stream
      const manager = new WebRTCReconnectionManager();

      // Set up callbacks
      manager.onStateChange((state) => {
        console.log(`🖥️ [MultiStream] Screen stream state: ${state}`);
      });

      // Start publishing
      await manager.startPublishing(streamConfig);

      // ✅ Register publisher after successful start
      publishingGuard.registerPublisher(streamPath, `${this.config.userId}-screen`);

      // Store manager
      this.streams.set('screen', manager);

      console.log('✅ [MultiStream] Screen share stream started');
    } catch (error) {
      // Release guard on failure
      publishingGuard.unregisterPublisher(streamPath);
      throw error;
    }
  }

  /**
   * Stop screen share stream
   */
  stopScreenStream(): void {
    const manager = this.streams.get('screen');
    if (manager) {
      console.log('🖥️ [MultiStream] Stopping screen share stream...');
      manager.stopPublishing(true);
      this.streams.delete('screen');

      // ✅ Unregister publishing guard
      if (this.config) {
        const streamPath = `studio_${this.config.sessionId}_${this.config.userId}_screen`;
        publishingGuard.unregisterPublisher(streamPath);
        console.log(`🔓 [MultiStream] Unregistered screen publisher for ${streamPath}`);
      }

      console.log('✅ [MultiStream] Screen share stream stopped');
    }
  }

  /**
   * Stop media audio stream
   */
  stopMediaStream(): void {
    const manager = this.streams.get('media');
    if (manager) {
      console.log('🎵 [MultiStream] Stopping media audio stream...');
      manager.stopPublishing(true);
      this.streams.delete('media');

      // ✅ Unregister publishing guard
      if (this.config) {
        const streamPath = `studio_${this.config.sessionId}_${this.config.userId}_media`;
        publishingGuard.unregisterPublisher(streamPath);
        console.log(`🔓 [MultiStream] Unregistered media publisher for ${streamPath}`);
      }

      console.log('✅ [MultiStream] Media audio stream stopped');
    }
  }

  /**
   * Stop camera stream
   */
  stopCameraStream(): void {
    const manager = this.streams.get('camera');
    if (manager) {
      console.log('📹 [MultiStream] Stopping camera stream...', {
        isRecording: this.isRecording
      });

      // ✅ CRITICAL: Don't stop tracks during recording - prevents 0:00 duration bug
      if (this.isRecording) {
        console.warn('⚠️ [MultiStream] Cannot stop camera stream during recording!');
        console.warn('⚠️ Recording is active. Skipping stream stop to prevent 0:00 duration.');
        return;
      }

      // ✅ Unregister from health monitor first
      const localStream = manager.getLocalStream();
      if (localStream) {
        this.healthMonitor.unregisterStream(localStream.id);
      }

      manager.stopPublishing(true);
      this.streams.delete('camera');

      // ✅ Unregister publishing guard
      if (this.config) {
        const streamPath = `studio_${this.config.sessionId}_${this.config.userId}_camera`;
        publishingGuard.unregisterPublisher(streamPath);
        console.log(`🔓 [MultiStream] Unregistered camera publisher for ${streamPath}`);
      }

      console.log('✅ [MultiStream] Camera stream stopped');
    }
  }

  /**
   * Stop all streams
   */
  stopAllStreams(): void {
    console.log('⏹️ [MultiStream] Stopping all streams...', {
      isRecording: this.isRecording
    });

    // ⚠️ Warning if stopping during recording
    if (this.isRecording) {
      console.warn('⚠️ [MultiStream] Stopping all streams during active recording!');
      console.warn('⚠️ This may cause recording issues. Consider calling setRecordingState(false) first.');
    }

    this.streams.forEach((manager, type) => {
      console.log(`⏹️ [MultiStream] Stopping ${type} stream...`);

      // Unregister from health monitor
      const localStream = manager.getLocalStream();
      if (localStream) {
        this.healthMonitor.unregisterStream(localStream.id);
      }

      manager.stopPublishing(true);

      // ✅ Unregister publishing guard for each stream
      if (this.config) {
        const streamPath = `studio_${this.config.sessionId}_${this.config.userId}_${type}`;
        publishingGuard.unregisterPublisher(streamPath);
        console.log(`🔓 [MultiStream] Unregistered ${type} publisher for ${streamPath}`);
      }
    });
    this.streams.clear();
    this.config = null;
    console.log('✅ [MultiStream] All streams stopped');
  }

  /**
   * Toggle camera
   * Uses Google Meet/Discord pattern: always request both video+audio on first track
   */
  async toggleCamera(enabled: boolean): Promise<void> {
    const manager = this.streams.get('camera');

    if (manager) {
      // Manager exists, just toggle the camera track
      await manager.toggleCamera(enabled);
    } else if (enabled && this.cameraStreamConfig) {
      // No manager yet (deferred publishing), but user is enabling camera
      // Use Google Meet/Discord pattern: request BOTH video and audio
      console.log('📡 [MultiStream] First track enabled - using Google Meet pattern (request both tracks)...');

      // Update config: enable camera, use alwaysRequestBothTracks flag
      this.cameraStreamConfig.cameraEnabled = true;
      this.cameraStreamConfig.alwaysRequestBothTracks = true;
      // Note: micEnabled stays as-is (false), but track will be requested and disabled

      // Create and start manager
      const newManager = new WebRTCReconnectionManager();
      newManager.onStateChange((state) => {
        console.log(`📹 [MultiStream] Camera stream state: ${state}`);
      });

      // Store manager immediately so getCameraStream() can access it
      this.streams.set('camera', newManager);

      // Start publishing in background - don't block on WebRTC connection
      // The local stream will be available immediately after getUserMedia
      newManager.startPublishing(this.cameraStreamConfig).catch((err) => {
        console.error('❌ [MultiStream] Failed to start publishing:', err);
        // Remove manager on failure
        this.streams.delete('camera');
      });

      // Wait briefly for getUserMedia to complete and stream to be available
      // This is much faster than waiting for full WebRTC connection (~100ms vs 2-3s)
      for (let i = 0; i < 20; i++) {
        await new Promise(resolve => setTimeout(resolve, 50));
        if (newManager.getLocalStream()) {
          console.log('✅ [MultiStream] Local stream ready for preview');
          break;
        }
      }

      console.log('✅ [MultiStream] Publisher starting (WebRTC establishing in background)');
    } else if (this.cameraStreamConfig) {
      // Just update the config for future use
      this.cameraStreamConfig.cameraEnabled = enabled;
    }
  }

  /**
   * Toggle microphone
   * Uses Google Meet/Discord pattern: always request both video+audio on first track
   */
  async toggleMicrophone(enabled: boolean): Promise<void> {
    const manager = this.streams.get('camera');

    if (manager) {
      // Manager exists, just toggle the microphone track
      await manager.toggleMicrophone(enabled);
    } else if (enabled && this.cameraStreamConfig) {
      // No manager yet (deferred publishing), but user is enabling mic
      // Use Google Meet/Discord pattern: request BOTH video and audio
      console.log('📡 [MultiStream] First track enabled - using Google Meet pattern (request both tracks)...');

      // Update config: enable mic, use alwaysRequestBothTracks flag
      this.cameraStreamConfig.micEnabled = true;
      this.cameraStreamConfig.alwaysRequestBothTracks = true;
      // Note: cameraEnabled stays as-is (false), but track will be requested and disabled

      // Create and start manager
      const newManager = new WebRTCReconnectionManager();
      newManager.onStateChange((state) => {
        console.log(`📹 [MultiStream] Camera stream state: ${state}`);
      });

      // Store manager immediately so getCameraStream() can access it
      this.streams.set('camera', newManager);

      // Start publishing in background - don't block on WebRTC connection
      // The local stream will be available immediately after getUserMedia
      newManager.startPublishing(this.cameraStreamConfig).catch((err) => {
        console.error('❌ [MultiStream] Failed to start publishing:', err);
        // Remove manager on failure
        this.streams.delete('camera');
      });

      // Wait briefly for getUserMedia to complete and stream to be available
      // This is much faster than waiting for full WebRTC connection (~100ms vs 2-3s)
      for (let i = 0; i < 20; i++) {
        await new Promise(resolve => setTimeout(resolve, 50));
        if (newManager.getLocalStream()) {
          console.log('✅ [MultiStream] Local stream ready for preview');
          break;
        }
      }

      console.log('✅ [MultiStream] Publisher starting (WebRTC establishing in background)');
    } else if (this.cameraStreamConfig) {
      // Just update the config for future use
      this.cameraStreamConfig.micEnabled = enabled;
    }
  }

  /**
   * Get local camera stream for preview
   */
  getCameraStream(): MediaStream | null {
    const manager = this.streams.get('camera');
    return manager ? manager.getLocalStream() : null;
  }

  /**
   * Get stream path for a specific stream type
   */
  getStreamPath(type: StreamType): string | null {
    const manager = this.streams.get(type);
    return manager ? manager.getStreamPath() : null;
  }

  /**
   * Check if a stream type is active
   */
  isStreamActive(type: StreamType): boolean {
    return this.streams.has(type);
  }

  /**
   * Get all active stream types
   */
  getActiveStreamTypes(): StreamType[] {
    return Array.from(this.streams.keys());
  }

  /**
   * Set recording state
   * CRITICAL: This prevents stream cleanup during active recording
   */
  setRecordingState(recording: boolean): void {
    console.log('[MultiStream] 🎬 Recording state changed:', {
      previous: this.isRecording,
      current: recording
    });

    this.isRecording = recording;

    // Notify health monitor
    this.healthMonitor.setRecordingState(recording);

    if (recording) {
      // Double-check all streams are healthy when starting recording
      const summary = this.healthMonitor.getSummary();
      console.log('[MultiStream] Stream health summary:', summary);

      if (summary.healthyStreams < summary.totalStreams) {
        console.error('[MultiStream] ⚠️ Not all streams are healthy!');
      }
    }
  }

  /**
   * Set up stream replacement callbacks for when WebRTC reconnection occurs
   * This ensures UI components get notified when streams are replaced after reconnection
   */
  onCameraStreamReplaced(callback: (newStream: MediaStream) => void): void {
    const manager = this.streams.get('camera');
    if (manager) {
      console.log('[MultiStream] Setting up camera stream replacement callback');
      manager.onStreamReplaced((newStream) => {
        console.log('🔄 [MultiStream] Camera stream replaced after reconnection:', {
          streamId: newStream.id,
          videoTracks: newStream.getVideoTracks().length,
          audioTracks: newStream.getAudioTracks().length,
        });
        callback(newStream);
      });
    } else {
      console.warn('[MultiStream] Cannot set camera stream callback - manager not initialized yet');
    }
  }

  /**
   * Set up screen share stream replacement callback
   */
  onScreenStreamReplaced(callback: (newStream: MediaStream) => void): void {
    const manager = this.streams.get('screen');
    if (manager) {
      console.log('[MultiStream] Setting up screen stream replacement callback');
      manager.onStreamReplaced((newStream) => {
        console.log('🔄 [MultiStream] Screen stream replaced after reconnection:', {
          streamId: newStream.id,
          videoTracks: newStream.getVideoTracks().length,
          audioTracks: newStream.getAudioTracks().length,
        });
        callback(newStream);
      });
    } else {
      console.warn('[MultiStream] Cannot set screen stream callback - manager not initialized yet');
    }
  }

  /**
   * Cleanup on destroy
   */
  destroy(): void {
    console.log('[MultiStream] Destroying...');

    // Must not be recording when destroying
    if (this.isRecording) {
      console.error('[MultiStream] ⚠️ Attempting to destroy while recording!');
    }

    // Destroy health monitor
    this.healthMonitor.destroy();

    // Stop all streams
    this.stopAllStreams();
  }
}
