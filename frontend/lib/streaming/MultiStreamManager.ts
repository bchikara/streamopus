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

  /**
   * Start camera stream (video + mic)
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
    };

    // Create reconnection manager for camera stream
    const manager = new WebRTCReconnectionManager();

    // Set up callbacks
    manager.onStateChange((state) => {
      console.log(`📹 [MultiStream] Camera stream state: ${state}`);
    });

    // Start publishing
    await manager.startPublishing(streamConfig);

    // Store manager
    this.streams.set('camera', manager);

    console.log('✅ [MultiStream] Camera stream started');
  }

  /**
   * Start media audio stream (audio only)
   */
  async startMediaStream(audioTrack: MediaStreamTrack): Promise<void> {
    if (!this.config) {
      throw new Error('MultiStreamManager not initialized - call startCameraStream first');
    }

    console.log('🎵 [MultiStream] Starting media audio stream...');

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

    // Store manager
    this.streams.set('media', manager);

    console.log('✅ [MultiStream] Media audio stream started');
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

    // Store manager
    this.streams.set('screen', manager);

    console.log('✅ [MultiStream] Screen share stream started');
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
      console.log('✅ [MultiStream] Media audio stream stopped');
    }
  }

  /**
   * Stop camera stream
   */
  stopCameraStream(): void {
    const manager = this.streams.get('camera');
    if (manager) {
      console.log('📹 [MultiStream] Stopping camera stream...');
      manager.stopPublishing(true);
      this.streams.delete('camera');
      console.log('✅ [MultiStream] Camera stream stopped');
    }
  }

  /**
   * Stop all streams
   */
  stopAllStreams(): void {
    console.log('⏹️ [MultiStream] Stopping all streams...');
    this.streams.forEach((manager, type) => {
      console.log(`⏹️ [MultiStream] Stopping ${type} stream...`);
      manager.stopPublishing(true);
    });
    this.streams.clear();
    this.config = null;
    console.log('✅ [MultiStream] All streams stopped');
  }

  /**
   * Toggle camera
   */
  toggleCamera(enabled: boolean): void {
    const manager = this.streams.get('camera');
    if (manager) {
      manager.toggleCamera(enabled);
    }
  }

  /**
   * Toggle microphone
   */
  toggleMicrophone(enabled: boolean): void {
    const manager = this.streams.get('camera');
    if (manager) {
      manager.toggleMicrophone(enabled);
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
}
