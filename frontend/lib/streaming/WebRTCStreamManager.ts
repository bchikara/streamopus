/**
 * WebRTC Stream Manager with MediaMTX (WHIP/WHEP)
 *
 * Architecture:
 * - Browser captures camera/mic → Apply background effects → WebRTC Publisher (WHIP)
 * - MediaMTX receives stream via WHIP → Forwards to other participants via WHEP
 * - Other browsers receive via WebRTC Player (WHEP)
 *
 * Benefits:
 * - Ultra-low latency (< 500ms)
 * - No FFmpeg needed
 * - Native browser support
 * - Automatic quality adaptation
 */

import { StatsCollector, ConnectionStats } from './StatsCollector';
import { AdaptiveQualityManager, QualityTier, QualityProfile } from './AdaptiveQualityManager';

export interface StreamConfig {
  sessionId: string;
  userId: string;
  userName: string;
  streamType: 'camera' | 'media' | 'screen' | string; // Type of stream for path suffix (string allows source_xxx)

  // Camera stream config
  cameraDeviceId?: string;
  micDeviceId?: string;
  cameraEnabled: boolean;
  micEnabled: boolean;
  backgroundEffect?: {
    type: 'blur' | 'image' | 'none';
    value?: string;
  };

  // Google Meet/Discord pattern: always request both video+audio tracks on first connection
  // Disabled tracks will have track.enabled = false instead of not existing
  // This avoids renegotiation when enabling the second track later
  alwaysRequestBothTracks?: boolean;

  // Media stream config (audio only)
  mediaAudioTrack?: MediaStreamTrack; // Direct audio track for media stream

  // Screen share stream config
  screenVideoTrack?: MediaStreamTrack; // Screen video track
  screenAudioTrack?: MediaStreamTrack; // Screen audio track (optional - system audio)

  // Additional source stream config (HDMI, external cameras, etc.)
  sourceVideoTrack?: MediaStreamTrack; // Source video track
  sourceAudioTrack?: MediaStreamTrack; // Source audio track
}

export class WebRTCStreamManager {
  private peerConnection: RTCPeerConnection | null = null;
  private mediaStream: MediaStream | null = null;
  private processedStream: MediaStream | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private videoElement: HTMLVideoElement | null = null;
  private animationFrameId: number | null = null;
  private backgroundImage: HTMLImageElement | null = null;
  private config: StreamConfig | null = null;
  private isPublishing = false;
  private isAborting = false; // Flag to track if we're aborting the connection
  private whipResourceUrl: string | null = null; // Store WHIP session URL for renegotiation
  private onConnectionFailedCallback: (() => void) | null = null; // Callback for connection failures
  private connectionId: string = ''; // Unique ID for this publisher connection (prevents conflicts)

  // ✅ ROBUSTNESS: Adaptive quality components
  private statsCollector: StatsCollector;
  private qualityManager: AdaptiveQualityManager;
  private currentQualityTier: QualityTier = 'HD';

  // MediaMTX WebRTC endpoint - Use backend proxy to avoid CORS issues
  private readonly MEDIAMTX_WEBRTC_URL = process.env.NEXT_PUBLIC_MEDIAMTX_URL || '/api/mediamtx';

  constructor() {
    // Generate unique connection ID
    this.connectionId = `conn_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    // Initialize stats collector
    this.statsCollector = new StatsCollector({
      interval: 1000, // Collect every second
      historySize: 30, // Keep 30 seconds of history
      onStatsUpdate: (stats: ConnectionStats) => {
        this.handleStatsUpdate(stats);
      },
      onQualityChange: (oldQuality: string, newQuality: string) => {
        console.log(`[WebRTC] Connection quality changed: ${oldQuality} → ${newQuality}`);
      }
    });

    // Initialize adaptive quality manager
    this.qualityManager = new AdaptiveQualityManager({
      enabled: true,
      minQuality: 'audio-only',
      maxQuality: 'HD',
      onQualityChange: (adjustment) => {
        console.log(`[WebRTC] 🔄 Quality adjustment: ${adjustment.from} → ${adjustment.to}`);
        console.log(`[WebRTC] Reason: ${adjustment.reason}`);
        this.applyQualityChange(adjustment.to);
      }
    });

    console.log(`[WebRTC] Manager initialized with adaptive quality (ID: ${this.connectionId})`);
  }

  /**
   * ✅ ROBUSTNESS: Handle stats update from collector
   * Feeds stats to quality manager for adaptive quality decisions
   */
  private handleStatsUpdate(stats: ConnectionStats): void {
    // Process stats with quality manager
    const newTier = this.qualityManager.processStats(stats);

    // Quality manager already calls applyQualityChange via callback
    // if adjustment is needed, so nothing else to do here
  }

  /**
   * ✅ ROBUSTNESS: Apply quality change to active connection
   * Adjusts video encoding parameters based on target quality tier
   */
  private async applyQualityChange(tier: QualityTier): Promise<void> {
    if (!this.peerConnection) {
      console.warn('[WebRTC] Cannot apply quality change - no peer connection');
      return;
    }

    const profile = this.qualityManager.getProfile(tier);
    this.currentQualityTier = tier;

    console.log(`[WebRTC] 🎯 Applying quality: ${tier}`, profile);

    // Handle audio-only mode (disable video)
    if (tier === 'audio-only') {
      const videoTrack = this.processedStream?.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.enabled = false;
        console.log('[WebRTC] 🔇 Disabled video track (audio-only mode)');
      }
      return;
    }

    // Re-enable video if coming back from audio-only
    const videoTrack = this.processedStream?.getVideoTracks()[0];
    if (videoTrack && !videoTrack.enabled) {
      videoTrack.enabled = true;
      console.log('[WebRTC] 📹 Re-enabled video track');
    }

    // Adjust video encoding parameters
    await this.adjustVideoEncoding(profile);
  }

  /**
   * ✅ ROBUSTNESS: Adjust video encoding parameters (bitrate, resolution, FPS)
   * Modifies RTP sender parameters AND video track constraints to match target quality profile
   */
  private async adjustVideoEncoding(profile: QualityProfile): Promise<void> {
    if (!this.peerConnection) {
      console.warn('[WebRTC] Cannot adjust encoding - no peer connection');
      return;
    }

    const senders = this.peerConnection.getSenders();
    const videoSender = senders.find(s => s.track?.kind === 'video');

    if (!videoSender || !videoSender.track) {
      console.warn('[WebRTC] No video sender or track found');
      return;
    }

    try {
      // Step 1: Apply constraints to the video track (changes resolution at source)
      // This is what Discord/Zoom do - adjust the track constraints dynamically
      console.log(`[WebRTC] Applying track constraints: ${profile.width}x${profile.height} @ ${profile.framerate}fps`);

      await videoSender.track.applyConstraints({
        width: { ideal: profile.width, max: profile.width },
        height: { ideal: profile.height, max: profile.height },
        frameRate: { ideal: profile.framerate, max: profile.framerate }
      });

      console.log(`[WebRTC] ✅ Track constraints applied successfully`);

      // Step 2: Update RTP sender encoding parameters (bitrate limits)
      const params = videoSender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }

      params.encodings[0].maxBitrate = profile.videoBitrate;
      params.encodings[0].maxFramerate = profile.framerate;

      await videoSender.setParameters(params);

      console.log(`[WebRTC] ✅ Video quality adjusted successfully:`, {
        tier: profile.tier,
        resolution: `${profile.width}x${profile.height}`,
        fps: profile.framerate,
        bitrate: `${Math.round(profile.videoBitrate / 1000)}kbps`
      });
    } catch (error) {
      console.error('[WebRTC] Failed to adjust video encoding:', error);
      // Fallback: At least try to adjust bitrate even if resolution change fails
      try {
        const params = videoSender.getParameters();
        if (!params.encodings || params.encodings.length === 0) {
          params.encodings = [{}];
        }
        params.encodings[0].maxBitrate = profile.videoBitrate;
        params.encodings[0].maxFramerate = profile.framerate;
        await videoSender.setParameters(params);
        console.log('[WebRTC] ⚠️ Fallback: Only bitrate/FPS adjusted (resolution change failed)');
      } catch (fallbackError) {
        console.error('[WebRTC] Fallback adjustment also failed:', fallbackError);
      }
    }
  }

  /**
   * ✅ ROBUSTNESS FIX: Fetch with timeout to prevent infinite hangs
   * Discord does this - prevents app freeze if MediaMTX is slow/down
   */
  private async fetchWithTimeout(
    url: string,
    options: RequestInit,
    timeoutMs: number = 10000
  ): Promise<Response> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      return response;
    } catch (error) {
      clearTimeout(timeoutId);
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`Request timeout after ${timeoutMs}ms`);
      }
      throw error;
    }
  }

  /**
   * Start publishing stream to MediaMTX via WHIP
   */
  async startPublishing(config: StreamConfig): Promise<void> {
    if (this.isPublishing) {
      console.warn('⚠️ [WebRTC] Already publishing');
      return;
    }

    this.config = config;
    console.log('🎬 [WebRTC] Starting publishing with config:', config);

    try {
      // 1. Get media stream (camera/mic OR media audio track)
      await this.setupMediaStream();

      // 2. Apply background effects if needed (camera stream only)
      await this.setupBackgroundProcessing();

      // 3. Create WebRTC publisher and connect to MediaMTX
      await this.createPublisher();

      this.isPublishing = true;
      console.log('✅ [WebRTC] Publishing started successfully');
    } catch (error) {
      console.error('❌ [WebRTC] Failed to start publishing:', error);
      this.stopPublishing();
      throw error;
    }
  }

  /**
   * Set up media stream from camera/mic OR from direct media audio track OR from screen share tracks OR from additional source tracks
   */
  private async setupMediaStream(): Promise<void> {
    // Handle additional source stream (video + optional audio OR audio only)
    if (this.config!.sourceVideoTrack || this.config!.sourceAudioTrack) {
      console.log('📹 [WebRTC] Using provided additional source tracks');
      const tracks: MediaStreamTrack[] = [];
      if (this.config!.sourceVideoTrack) {
        tracks.push(this.config!.sourceVideoTrack);
        console.log('📹 [WebRTC] Including source video track');
      }
      if (this.config!.sourceAudioTrack) {
        tracks.push(this.config!.sourceAudioTrack);
        console.log('📹 [WebRTC] Including source audio track');
      }
      this.mediaStream = new MediaStream(tracks);
      console.log('✅ [WebRTC] Additional source stream ready');
      return;
    }

    // Handle screen share stream (video + optional audio)
    if (this.config!.screenVideoTrack) {
      console.log('🖥️ [WebRTC] Using provided screen share tracks');
      const tracks: MediaStreamTrack[] = [this.config!.screenVideoTrack];
      if (this.config!.screenAudioTrack) {
        tracks.push(this.config!.screenAudioTrack);
        console.log('🖥️ [WebRTC] Including screen audio track');
      }
      this.mediaStream = new MediaStream(tracks);
      console.log('✅ [WebRTC] Screen share stream ready');
      return;
    }

    // Handle media audio stream (direct audio track)
    if (this.config!.mediaAudioTrack) {
      console.log('🎵 [WebRTC] Using provided media audio track');
      this.mediaStream = new MediaStream([this.config!.mediaAudioTrack]);
      console.log('✅ [WebRTC] Media audio stream ready');
      return;
    }

    // Handle camera/mic stream
    // Detect device type for adaptive quality
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    const isIPad = /iPad/i.test(navigator.userAgent) ||
                   (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    // Adaptive video constraints based on device
    // CRITICAL: iPad needs MUCH lower quality for stable uploads
    let videoConstraints;
    if (isIPad) {
      // iPad: Very conservative settings for upload stability
      // iPads struggle with sustained high-quality uploads due to:
      // - Weaker WiFi antennas
      // - Thermal throttling
      // - Limited upload bandwidth
      videoConstraints = {
        deviceId: this.config!.cameraDeviceId
          ? { ideal: this.config!.cameraDeviceId }
          : undefined,
        width: { ideal: 640, max: 960 },     // 480p-720p max
        height: { ideal: 360, max: 540 },    // Maintain 16:9 aspect ratio
        aspectRatio: { ideal: 16/9 },        // Force 16:9 landscape
        frameRate: { ideal: 20, max: 24 },   // Lower FPS for stability
      };
      console.log('📱 [WebRTC] iPad detected - using conservative quality: 640x360 (16:9) @20fps for stable upload');
    } else if (isMobile) {
      // Mobile phones: Moderate quality
      videoConstraints = {
        deviceId: this.config!.cameraDeviceId
          ? { ideal: this.config!.cameraDeviceId }
          : undefined,
        width: { ideal: 960, max: 1280 },
        height: { ideal: 540, max: 720 },
        aspectRatio: { ideal: 16/9 },        // Force 16:9 landscape
        frameRate: { ideal: 24, max: 24 },
      };
      console.log('📱 [WebRTC] Mobile detected - using moderate quality: 960x540 (16:9) @24fps');
    } else {
      // Desktop: Use high quality
      videoConstraints = {
        deviceId: this.config!.cameraDeviceId
          ? { ideal: this.config!.cameraDeviceId }
          : undefined,
        width: { ideal: 1920, max: 1920 },
        height: { ideal: 1080, max: 1080 },
        aspectRatio: { ideal: 16/9 },        // Force 16:9 landscape
        frameRate: { ideal: 30, max: 30 },
      };
      console.log('💻 [WebRTC] Desktop detected - using high quality: 1920x1080 (16:9) @30fps');
    }

    // Google Meet/Discord pattern: request both tracks if flag is set
    // Disabled tracks will be set to track.enabled = false after getting the stream
    const shouldRequestVideo = this.config!.cameraEnabled || this.config!.alwaysRequestBothTracks;
    const shouldRequestAudio = this.config!.micEnabled || this.config!.alwaysRequestBothTracks;

    const constraints: MediaStreamConstraints = {
      video: shouldRequestVideo ? videoConstraints : false,
      audio: shouldRequestAudio ? {
        deviceId: this.config!.micDeviceId
          ? { ideal: this.config!.micDeviceId }
          : undefined,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: 48000,
      } : false,
    };

    console.log('📹 [WebRTC] Requesting media stream:', constraints);
    if (this.config!.alwaysRequestBothTracks) {
      console.log('🎯 [WebRTC] Google Meet/Discord pattern: requesting both tracks, will disable unused ones');
    }
    this.mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
    console.log('✅ [WebRTC] Got media stream');

    // Disable tracks that weren't actually requested by user (Google Meet/Discord pattern)
    if (this.config!.alwaysRequestBothTracks) {
      if (!this.config!.cameraEnabled) {
        const videoTrack = this.mediaStream.getVideoTracks()[0];
        if (videoTrack) {
          videoTrack.enabled = false;
          console.log('📹 [WebRTC] Video track disabled (not requested by user)');
        }
      }
      if (!this.config!.micEnabled) {
        const audioTrack = this.mediaStream.getAudioTracks()[0];
        if (audioTrack) {
          audioTrack.enabled = false;
          console.log('🎤 [WebRTC] Audio track disabled (not requested by user)');
        }
      }
    }
  }

  /**
   * Set up canvas for background processing
   */
  private async setupBackgroundProcessing(): Promise<void> {
    if (!this.mediaStream) {
      return;
    }

    if (!this.config!.cameraEnabled) {
      console.log('📹 [WebRTC] Camera disabled - using audio only, creating separate processedStream');
      // IMPORTANT: Create NEW stream object, don't use same reference
      this.processedStream = new MediaStream(this.mediaStream.getTracks());
      return;
    }

    const effect = this.config!.backgroundEffect;

    // Skip background processing if no effect or effect is disabled (blur:0 or none)
    if (!effect ||
        effect.type === 'none' ||
        (effect.type === 'blur' && (!effect.value || effect.value === '0'))) {
      console.log('📹 [WebRTC] No background effect - creating copy of stream');
      // IMPORTANT: Create NEW stream object, don't use same reference
      this.processedStream = new MediaStream(this.mediaStream.getTracks());
      return;
    }

    console.log('🎨 [WebRTC] Setting up background processing:', effect);

    // Detect device type for adaptive canvas size
    const isMobile = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    const isIPad = /iPad/i.test(navigator.userAgent) ||
                   (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    // Create canvas with resolution matching device capabilities
    this.canvas = document.createElement('canvas');
    if (isMobile || isIPad) {
      this.canvas.width = 1280;
      this.canvas.height = 720;
      console.log('📱 [WebRTC] Canvas size: 720p (mobile/iPad)');
    } else {
      this.canvas.width = 1920;
      this.canvas.height = 1080;
      console.log('💻 [WebRTC] Canvas size: 1080p (desktop)');
    }
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true })!;

    // Create video element to read from stream
    this.videoElement = document.createElement('video');
    this.videoElement.srcObject = this.mediaStream;
    this.videoElement.play();

    // Load background image if needed
    if (effect.type === 'image' && effect.value) {
      this.backgroundImage = new Image();
      this.backgroundImage.crossOrigin = 'anonymous';
      this.backgroundImage.src = effect.value;
      await new Promise((resolve, reject) => {
        this.backgroundImage!.onload = resolve;
        this.backgroundImage!.onerror = reject;
      });
      console.log('✅ [WebRTC] Background image loaded');
    }

    // Start processing frames
    this.processFrame();

    // Create stream from canvas with appropriate framerate
    const frameRate = (isMobile || isIPad) ? 24 : 30;
    const canvasStream = this.canvas.captureStream(frameRate);
    console.log(`🎥 [WebRTC] Canvas stream framerate: ${frameRate}fps`);

    // Combine canvas video with original audio
    this.processedStream = new MediaStream();

    // Add video track from canvas
    const videoTracks = canvasStream.getVideoTracks();
    if (videoTracks.length > 0) {
      this.processedStream.addTrack(videoTracks[0]);
    }

    // Add audio track from original stream (microphone)
    const audioTracks = this.mediaStream.getAudioTracks();
    if (audioTracks.length > 0) {
      this.processedStream.addTrack(audioTracks[0]);
    }

    console.log('✅ [WebRTC] Background processing set up');
  }

  /**
   * Process video frames with background effects
   */
  private processFrame = (): void => {
    if (!this.canvas || !this.ctx || !this.videoElement || !this.config) {
      return;
    }

    const effect = this.config.backgroundEffect;

    if (effect?.type === 'blur') {
      // Apply blur to background
      this.ctx.filter = `blur(${effect.value || 10}px)`;
      this.ctx.drawImage(this.videoElement, 0, 0, this.canvas.width, this.canvas.height);
      this.ctx.filter = 'none';
    } else if (effect?.type === 'image' && this.backgroundImage) {
      // Draw background image
      this.ctx.drawImage(this.backgroundImage, 0, 0, this.canvas.width, this.canvas.height);
      // Draw video on top (TODO: add person segmentation)
      this.ctx.drawImage(this.videoElement, 0, 0, this.canvas.width, this.canvas.height);
    } else {
      // No effect
      this.ctx.drawImage(this.videoElement, 0, 0, this.canvas.width, this.canvas.height);
    }

    this.animationFrameId = requestAnimationFrame(this.processFrame);
  };

  /**
   * Create WebRTC publisher using WHIP protocol
   */
  private async createPublisher(): Promise<void> {
    if (!this.processedStream) {
      throw new Error('No stream to publish');
    }

    // Generate unique connection ID if not already set
    // Used for backend tracking, but NOT included in stream path
    // (stream path must be predictable for WHEP players to find it)
    if (!this.connectionId) {
      this.connectionId = `${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      console.log(`🆔 [WebRTC] Generated connection ID: ${this.connectionId}`);
    }

    // Stream path format (must be predictable for WHEP players)
    // Format: studio_{sessionId}_{userId}_{streamType}
    const streamPath = `studio_${this.config!.sessionId}_${this.config!.userId}_${this.config!.streamType}`;
    const whipUrl = `${this.MEDIAMTX_WEBRTC_URL}/${streamPath}/whip`;

    console.log(`📤 [WebRTC] Publishing ${this.config!.streamType} stream to: ${whipUrl}`);

    // Create RTCPeerConnection
    this.peerConnection = new RTCPeerConnection({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
      ],
    });

    // Set up persistent connection state monitoring
    // These handlers continue to monitor after initial connection succeeds
    this.peerConnection.onconnectionstatechange = () => {
      const state = this.peerConnection?.connectionState;
      console.log(`🔌 [WebRTC Publisher] Connection state changed: ${state}`);

      if (state === 'failed' || state === 'disconnected' || state === 'closed') {
        console.warn(`⚠️ [WebRTC Publisher] Connection ${state} - triggering reconnection callback`);
        if (this.onConnectionFailedCallback) {
          this.onConnectionFailedCallback();
        }
      }
    };

    this.peerConnection.oniceconnectionstatechange = () => {
      const iceState = this.peerConnection?.iceConnectionState;
      console.log(`🧊 [WebRTC Publisher] ICE connection state changed: ${iceState}`);

      if (iceState === 'failed' || iceState === 'disconnected' || iceState === 'closed') {
        console.warn(`⚠️ [WebRTC Publisher] ICE connection ${iceState} - triggering reconnection callback`);
        if (this.onConnectionFailedCallback) {
          this.onConnectionFailedCallback();
        }
      }
    };

    // Add tracks to peer connection with encoding parameters
    this.processedStream.getTracks().forEach(track => {
      const sender = this.peerConnection!.addTrack(track, this.processedStream!);

      // Set encoding parameters for video tracks to limit bitrate
      if (track.kind === 'video') {
        const parameters = sender.getParameters();
        if (!parameters.encodings || parameters.encodings.length === 0) {
          parameters.encodings = [{}];
        }

        // Set maximum bitrate based on resolution
        // Aligned with Google Meet/Zoom standards, with iPad optimization
        const videoTrack = track as MediaStreamTrack;
        const settings = videoTrack.getSettings();
        const height = settings.height || 720;

        // Detect if this is an iPad for extra conservative bitrate
        const isIPad = /iPad/i.test(navigator.userAgent) ||
                       (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

        if (height >= 1080) {
          parameters.encodings[0].maxBitrate = 2500000; // 2.5 Mbps for 1080p
        } else if (height >= 720) {
          // iPad gets lower bitrate even for 720p
          parameters.encodings[0].maxBitrate = isIPad ? 1000000 : 1500000; // 1.0 or 1.5 Mbps
        } else if (height >= 480) {
          // 480p: Very conservative for iPad
          parameters.encodings[0].maxBitrate = isIPad ? 600000 : 800000; // 600 or 800 kbps
        } else {
          parameters.encodings[0].maxBitrate = 500000; // 500 kbps for very low res
        }

        console.log(`📊 [WebRTC] Video bitrate limit: ${parameters.encodings[0].maxBitrate / 1000000} Mbps for ${height}p${isIPad ? ' (iPad optimized)' : ''}`);

        sender.setParameters(parameters).catch((err) => {
          console.warn('⚠️ [WebRTC] Failed to set video encoding parameters:', err);
        });
      }

      // Set encoding parameters for audio tracks to limit bitrate
      if (track.kind === 'audio') {
        const parameters = sender.getParameters();
        if (!parameters.encodings || parameters.encodings.length === 0) {
          parameters.encodings = [{}];
        }

        // Set audio bitrate based on stream type
        // Camera mic audio: 64 kbps (voice quality, matches Zoom/Meet)
        // Media audio: 128 kbps (music quality, stereo)
        const isMediaStream = this.config!.streamType === 'media';

        if (isMediaStream) {
          parameters.encodings[0].maxBitrate = 128000; // 128 kbps for media audio (music)
        } else {
          parameters.encodings[0].maxBitrate = 64000; // 64 kbps for mic audio (voice)
        }

        parameters.encodings[0].priority = isMediaStream ? 'high' : 'medium';

        console.log(`📊 [WebRTC] Audio bitrate limit: ${parameters.encodings[0].maxBitrate / 1000} kbps (${isMediaStream ? 'media' : 'mic'})`);

        sender.setParameters(parameters).catch((err) => {
          console.warn('⚠️ [WebRTC] Failed to set audio encoding parameters:', err);
        });
      }
    });

    // Create offer
    const offer = await this.peerConnection.createOffer();

    // Modify SDP to add bitrate constraints (backup method)
    let sdp = offer.sdp || '';

    // Add b=AS and b=TIAS lines for video (Application-Specific maximum bitrate)
    // This ensures MediaMTX and receiving clients respect the bitrate limit
    if (sdp.includes('m=video') && !sdp.includes('b=AS:')) {
      // Detect device type for appropriate bitrate limit
      const isIPad = /iPad/i.test(navigator.userAgent) ||
                     (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const isMobile = /iPhone|iPod|Android/i.test(navigator.userAgent);

      // Set SDP bitrate based on device capabilities
      let videoBitrateKbps;
      if (isIPad) {
        videoBitrateKbps = 1000; // 1 Mbps for iPad (conservative)
      } else if (isMobile) {
        videoBitrateKbps = 1500; // 1.5 Mbps for mobile
      } else {
        videoBitrateKbps = 2500; // 2.5 Mbps for desktop
      }

      // Find the m=video line and add both bitrate lines after it
      sdp = sdp.replace(/(m=video[^\r\n]*\r\n)/, (match) => {
        return match + `b=AS:${videoBitrateKbps}\r\nb=TIAS:${videoBitrateKbps * 1000}\r\n`;
      });
      console.log(`📊 [WebRTC] Added video bitrate constraints to SDP: ${videoBitrateKbps / 1000} Mbps${isIPad ? ' (iPad)' : isMobile ? ' (Mobile)' : ''}`);
    }

    // Add audio bitrate constraints to SDP
    if (sdp.includes('m=audio') && !sdp.includes('b=AS:')) {
      const isMediaStream = this.config!.streamType === 'media';
      const audioBitrate = isMediaStream ? 128 : 64; // kbps

      sdp = sdp.replace(/(m=audio[^\r\n]*\r\n)/, (match) => {
        return match + `b=AS:${audioBitrate}\r\nb=TIAS:${audioBitrate * 1000}\r\n`; // 64 or 128 kbps for audio
      });
      console.log(`📊 [WebRTC] Added audio bitrate constraints to SDP: ${audioBitrate} kbps`);
    }

    await this.peerConnection.setLocalDescription({
      type: offer.type,
      sdp: sdp,
    });

    // Wait for ICE gathering to collect at least some candidates
    console.log('⏳ [WebRTC] Waiting for ICE candidates...');
    await this.waitForICEGathering();

    // Check if we were aborted during ICE gathering (cleanup was called)
    if (this.isAborting) {
      console.log('⏹️ [WebRTC] Connection aborted during ICE gathering - stopping gracefully');
      throw new Error('Connection aborted');
    }

    // Check if peerConnection still exists
    if (!this.peerConnection || !this.peerConnection.localDescription) {
      throw new Error('PeerConnection or localDescription is null after ICE gathering');
    }

    const candidateCount = this.peerConnection.localDescription.sdp.split('a=candidate:').length - 1 || 0;
    console.log(`📡 [WebRTC] Sending offer to MediaMTX with ${candidateCount} ICE candidates`);

    // Send offer to MediaMTX via WHIP (✅ with 10s timeout)
    const response = await this.fetchWithTimeout(whipUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/sdp',
      },
      body: this.peerConnection.localDescription.sdp,
    }, 10000);

    if (!response.ok) {
      const errorText = await response.text();
      console.error('❌ [WebRTC] WHIP error response:', errorText);
      throw new Error(`WHIP request failed: ${response.status} ${response.statusText}`);
    }

    // Store WHIP resource URL for renegotiation (from Location header or same URL)
    this.whipResourceUrl = response.headers.get('Location') || whipUrl;
    console.log('📍 [WebRTC] Stored WHIP session URL:', this.whipResourceUrl);

    // Get answer from MediaMTX
    const answerSdp = await response.text();
    await this.peerConnection.setRemoteDescription({
      type: 'answer',
      sdp: answerSdp,
    });

    console.log('⏳ [WebRTC] Waiting for connection to establish...');

    // Wait for connection to establish
    await this.waitForConnection();

    console.log('✅ [WebRTC] Publisher connected to MediaMTX');

    // ✅ ROBUSTNESS: Start collecting stats for adaptive quality
    if (this.peerConnection) {
      console.log('[WebRTC] Starting stats collection for adaptive quality');
      this.statsCollector.start(this.peerConnection);
    }
  }

  /**
   * Renegotiate connection (when tracks are added/removed)
   * @deprecated This should NOT be called with Google Meet/Discord pattern (alwaysRequestBothTracks)
   * With that pattern, both tracks always exist and we just toggle track.enabled
   */
  private async renegotiate(): Promise<void> {
    console.error('⚠️ [WebRTC] DEPRECATED: renegotiate() should not be called with Google Meet pattern!');
    console.error('⚠️ [WebRTC] All tracks should already exist. Just toggle track.enabled instead.');

    if (!this.peerConnection || !this.whipResourceUrl) {
      console.warn('⚠️ [WebRTC] Cannot renegotiate - no peer connection or session URL');
      return;
    }

    console.log('🔄 [WebRTC] Starting renegotiation (fallback - should not happen)...');

    try {
      // Create new offer
      const offer = await this.peerConnection.createOffer();
      await this.peerConnection.setLocalDescription(offer);

      // Wait for ICE gathering
      await this.waitForICEGathering();

      // Check if peerConnection still exists
      if (!this.peerConnection || !this.peerConnection.localDescription) {
        throw new Error('PeerConnection or localDescription is null after ICE gathering during renegotiation');
      }

      console.log('📤 [WebRTC] Sending renegotiation offer via PATCH');

      // Send offer to MediaMTX via PATCH (✅ with 10s timeout)
      const response = await this.fetchWithTimeout(this.whipResourceUrl, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/sdp',
        },
        body: this.peerConnection.localDescription.sdp,
      }, 10000);

      if (!response.ok) {
        const errorText = await response.text();
        console.error('❌ [WebRTC] Renegotiation PATCH error:', errorText);
        throw new Error(`Renegotiation failed: ${response.status} ${response.statusText}`);
      }

      // Get answer from MediaMTX
      const answerSdp = await response.text();
      await this.peerConnection.setRemoteDescription({
        type: 'answer',
        sdp: answerSdp,
      });

      console.log('✅ [WebRTC] Renegotiation complete');
    } catch (error) {
      console.error('❌ [WebRTC] Renegotiation error:', error);
      throw error;
    }
  }

  /**
   * Wait for ICE gathering to complete (with timeout)
   */
  private waitForICEGathering(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.peerConnection?.iceGatheringState === 'complete') {
        resolve();
        return;
      }

      // Set timeout to prevent hanging (5 seconds max)
      const timeout = setTimeout(() => {
        console.warn('⚠️ [WebRTC] ICE gathering timeout - proceeding anyway');
        resolve(); // Resolve anyway to allow connection to proceed
      }, 5000);

      this.peerConnection!.onicegatheringstatechange = () => {
        if (this.peerConnection?.iceGatheringState === 'complete') {
          clearTimeout(timeout);
          console.log('✅ [WebRTC] ICE gathering complete');
          resolve();
        }
      };
    });
  }

  /**
   * Wait for WebRTC connection to establish (with timeout)
   */
  private waitForConnection(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.peerConnection?.connectionState === 'connected') {
        resolve();
        return;
      }

      // Set timeout (10 seconds max)
      const timeout = setTimeout(() => {
        const state = this.peerConnection?.connectionState;
        console.error(`❌ [WebRTC] Connection timeout (state: ${state})`);
        reject(new Error(`Connection timeout - state: ${state}`));
      }, 10000);

      this.peerConnection!.onconnectionstatechange = () => {
        const state = this.peerConnection?.connectionState;
        console.log(`🔌 [WebRTC] Connection state: ${state}`);

        if (state === 'connected') {
          clearTimeout(timeout);
          resolve();
        } else if (state === 'failed' || state === 'closed') {
          clearTimeout(timeout);
          reject(new Error(`Connection ${state}`));
        }
      };
    });
  }

  /**
   * Stop publishing
   * @param stopTracks - If true, also stop the media tracks (camera/mic). Default false to support React remounting.
   */
  stopPublishing(stopTracks: boolean = false): void {
    console.log('⏹️ [WebRTC] Stopping publishing', { stopTracks });

    // Set abort flag to signal any ongoing connection attempts to stop
    this.isAborting = true;

    // Stop stats collection
    this.statsCollector.stop();

    // Stop animation frame
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }

    // Close peer connection
    if (this.peerConnection) {
      this.peerConnection.close();
      this.peerConnection = null;
    }

    // Only stop media tracks if explicitly requested (e.g., user leaving studio)
    // By default, keep tracks alive to support React remounting (Strict Mode)
    if (stopTracks) {
      console.log('🛑 [WebRTC] Stopping media tracks');
      if (this.mediaStream) {
        this.mediaStream.getTracks().forEach(track => track.stop());
        this.mediaStream = null;
      }

      if (this.processedStream) {
        this.processedStream.getTracks().forEach(track => track.stop());
        this.processedStream = null;
      }
    } else {
      console.log('📹 [WebRTC] Keeping media tracks alive (streams will be reused)');
    }

    // Clean up video element
    if (this.videoElement) {
      this.videoElement.pause();
      this.videoElement.srcObject = null;
      this.videoElement = null;
    }

    // Clean up canvas
    this.canvas = null;
    this.ctx = null;
    this.backgroundImage = null;

    this.isPublishing = false;
    this.config = null;

    console.log('✅ [WebRTC] Publishing stopped');
  }

  /**
   * Get local preview stream
   */
  getLocalStream(): MediaStream | null {
    return this.processedStream || this.mediaStream;
  }

  /**
   * Toggle camera
   * Google Meet/Discord pattern: track already exists, just enable/disable it
   */
  async toggleCamera(enabled: boolean): Promise<void> {
    if (!this.config) return;

    const stream = this.processedStream || this.mediaStream;
    const videoTrack = stream?.getVideoTracks()[0];

    if (videoTrack) {
      // Track exists, just enable/disable it (Google Meet/Discord pattern)
      videoTrack.enabled = enabled;
      this.config.cameraEnabled = enabled;
      console.log(`📹 [WebRTC] Camera ${enabled ? 'ON' : 'OFF'} (track.enabled toggled)`);
    } else {
      // This should not happen with alwaysRequestBothTracks pattern
      console.error('❌ [WebRTC] No video track exists! This should not happen with Google Meet pattern.');
      console.error('⚠️ [WebRTC] Make sure alwaysRequestBothTracks was set when creating the connection.');
    }
  }

  /**
   * Toggle microphone
   * Google Meet/Discord pattern: track already exists, just enable/disable it
   */
  async toggleMicrophone(enabled: boolean): Promise<void> {
    if (!this.config) return;

    const stream = this.processedStream || this.mediaStream;
    const audioTrack = stream?.getAudioTracks()[0];

    if (audioTrack) {
      // Track exists, just enable/disable it (Google Meet/Discord pattern)
      audioTrack.enabled = enabled;
      this.config.micEnabled = enabled;
      console.log(`🎤 [WebRTC] Microphone ${enabled ? 'ON' : 'OFF'} (track.enabled toggled)`);
    } else {
      // This should not happen with alwaysRequestBothTracks pattern
      console.error('❌ [WebRTC] No audio track exists! This should not happen with Google Meet pattern.');
      console.error('⚠️ [WebRTC] Make sure alwaysRequestBothTracks was set when creating the connection.');
    }
  }

  /**
   * Check if currently publishing
   */
  isActive(): boolean {
    return this.isPublishing && this.peerConnection?.connectionState === 'connected';
  }

  /**
   * Get stream path for this publisher
   */
  getStreamPath(): string | null {
    if (!this.config) return null;
    return `studio_${this.config.sessionId}_${this.config.userId}_${this.config.streamType}`;
  }

  /**
   * Set callback for connection failures (disconnected, failed, closed)
   * This allows the reconnection manager to be notified immediately
   */
  onConnectionFailed(callback: () => void): void {
    this.onConnectionFailedCallback = callback;
  }

}

/**
 * WebRTC Player using WHEP protocol
 */
export class WebRTCPlayer {
  private peerConnection: RTCPeerConnection | null = null;
  private remoteStream: MediaStream | null = null;
  private streamPath: string;
  private onStreamCallback: ((stream: MediaStream) => void) | null = null;
  private onConnectionFailedCallback: (() => void) | null = null; // Callback for connection failures
  private isAborting = false; // Flag to track if we're aborting the connection

  // MediaMTX WebRTC endpoint - Use backend proxy to avoid CORS issues
  private readonly MEDIAMTX_WEBRTC_URL = process.env.NEXT_PUBLIC_MEDIAMTX_URL || '/api/mediamtx';

  constructor(streamPath: string) {
    this.streamPath = streamPath;
  }

  /**
   * ✅ ROBUSTNESS FIX: Fetch with timeout to prevent infinite hangs
   */
  private async fetchWithTimeout(
    url: string,
    options: RequestInit,
    timeoutMs: number = 10000
  ): Promise<Response> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      return response;
    } catch (error) {
      clearTimeout(timeoutId);
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`Request timeout after ${timeoutMs}ms`);
      }
      throw error;
    }
  }

  /**
   * Start playing stream from MediaMTX via WHEP
   */
  async startPlaying(): Promise<void> {
    const whepUrl = `${this.MEDIAMTX_WEBRTC_URL}/${this.streamPath}/whep`;

    console.log(`📥 [WebRTC] Playing from: ${whepUrl}`);

    // Reset abort flag
    this.isAborting = false;

    // Create RTCPeerConnection
    this.peerConnection = new RTCPeerConnection({
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
      ],
    });

    // Set up persistent connection state monitoring
    // These handlers continue to monitor after initial connection succeeds
    this.peerConnection.onconnectionstatechange = () => {
      const state = this.peerConnection?.connectionState;
      console.log(`🔌 [WebRTC Player] Connection state changed: ${state}`);

      if (state === 'failed' || state === 'disconnected' || state === 'closed') {
        console.warn(`⚠️ [WebRTC Player] Connection ${state} - triggering reconnection callback`);
        if (this.onConnectionFailedCallback) {
          this.onConnectionFailedCallback();
        }
      }
    };

    this.peerConnection.oniceconnectionstatechange = () => {
      const iceState = this.peerConnection?.iceConnectionState;
      console.log(`🧊 [WebRTC Player] ICE connection state changed: ${iceState}`);

      if (iceState === 'failed' || iceState === 'disconnected' || iceState === 'closed') {
        console.warn(`⚠️ [WebRTC Player] ICE connection ${iceState} - triggering reconnection callback`);
        if (this.onConnectionFailedCallback) {
          this.onConnectionFailedCallback();
        }
      }
    };

    // Handle incoming tracks
    this.peerConnection.ontrack = (event) => {
      console.log('📹 [WebRTC] Received track:', event.track.kind);

      if (!this.remoteStream) {
        this.remoteStream = new MediaStream();
      }

      this.remoteStream.addTrack(event.track);

      if (this.onStreamCallback) {
        this.onStreamCallback(this.remoteStream);
      }
    };

    // Add transceiver to receive media
    this.peerConnection.addTransceiver('video', { direction: 'recvonly' });
    this.peerConnection.addTransceiver('audio', { direction: 'recvonly' });

    // Create offer
    const offer = await this.peerConnection.createOffer();
    await this.peerConnection.setLocalDescription(offer);

    // Wait for ICE gathering
    console.log('⏳ [WebRTC Player] Waiting for ICE candidates...');
    await this.waitForICEGathering();

    // Check if we were aborted during ICE gathering (cleanup was called)
    if (this.isAborting) {
      console.log('⏹️ [WebRTC Player] Connection aborted during ICE gathering - stopping gracefully');
      throw new Error('Connection aborted');
    }

    // Check if peerConnection still exists
    if (!this.peerConnection || !this.peerConnection.localDescription) {
      throw new Error('PeerConnection or localDescription is null after ICE gathering');
    }

    const candidateCount = this.peerConnection.localDescription.sdp.split('a=candidate:').length - 1 || 0;
    console.log(`📡 [WebRTC Player] Sending offer to MediaMTX with ${candidateCount} ICE candidates`);

    // Send offer to MediaMTX via WHEP (✅ with 10s timeout)
    console.log('📤 [WebRTC Player] Sending WHEP offer to MediaMTX...');
    const response = await this.fetchWithTimeout(whepUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/sdp',
      },
      body: this.peerConnection.localDescription.sdp,
    }, 10000);

    console.log(`📥 [WebRTC Player] WHEP response status: ${response.status}`);

    if (!response.ok) {
      const errorText = await response.text();
      console.error('❌ [WebRTC Player] WHEP error response:', {
        status: response.status,
        statusText: response.statusText,
        error: errorText,
      });
      throw new Error(`WHEP request failed: ${response.status} ${response.statusText}`);
    }

    // Get answer from MediaMTX
    const answerSdp = await response.text();
    console.log('✅ [WebRTC Player] Got answer from MediaMTX, setting remote description...');

    // Log answer SDP for debugging
    const answerLines = answerSdp.split('\n').length;
    console.log(`📝 [WebRTC Player] Answer SDP has ${answerLines} lines`);

    await this.peerConnection.setRemoteDescription({
      type: 'answer',
      sdp: answerSdp,
    });

    console.log('✅ [WebRTC Player] Remote description set successfully');

    console.log('⏳ [WebRTC Player] Waiting for connection to establish...');

    // Wait for connection to establish
    await this.waitForConnection();

    console.log('✅ [WebRTC] Player connected to MediaMTX');
  }

  /**
   * Wait for ICE gathering (with timeout)
   */
  private waitForICEGathering(): Promise<void> {
    return new Promise((resolve) => {
      if (this.peerConnection?.iceGatheringState === 'complete') {
        console.log('✅ [WebRTC Player] ICE gathering already complete');
        resolve();
        return;
      }

      // Set timeout to prevent hanging
      const timeout = setTimeout(() => {
        console.log('⚠️ [WebRTC Player] ICE gathering timeout - proceeding anyway');
        resolve();
      }, 5000);

      this.peerConnection!.onicegatheringstatechange = () => {
        if (this.peerConnection?.iceGatheringState === 'complete') {
          console.log('✅ [WebRTC Player] ICE gathering complete');
          clearTimeout(timeout);
          resolve();
        }
      };
    });
  }

  /**
   * Wait for WebRTC connection to establish (with timeout)
   */
  private waitForConnection(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.peerConnection?.connectionState === 'connected') {
        console.log('✅ [WebRTC Player] Already connected');
        resolve();
        return;
      }

      console.log(`⏳ [WebRTC Player] Waiting for connection (current state: ${this.peerConnection?.connectionState})`);

      // Set timeout (15 seconds to allow for ICE gathering)
      const timeout = setTimeout(() => {
        const connState = this.peerConnection?.connectionState;
        const iceState = this.peerConnection?.iceConnectionState;
        const gatherState = this.peerConnection?.iceGatheringState;
        console.error(`❌ [WebRTC Player] Connection timeout after 15s:`, {
          connectionState: connState,
          iceConnectionState: iceState,
          iceGatheringState: gatherState,
          remoteTracks: this.remoteStream?.getTracks().length || 0,
        });
        reject(new Error(`Connection timeout - connectionState: ${connState}, iceState: ${iceState}`));
      }, 15000);

      this.peerConnection!.onconnectionstatechange = () => {
        const state = this.peerConnection?.connectionState;
        console.log(`🔌 [WebRTC Player] Connection state: ${state}`);

        if (state === 'connected') {
          console.log('✅ [WebRTC Player] Connection established');
          clearTimeout(timeout);
          resolve();
        } else if (state === 'failed' || state === 'closed') {
          clearTimeout(timeout);
          reject(new Error(`Connection ${state}`));
        }
      };

      // Also monitor ICE connection state
      this.peerConnection!.oniceconnectionstatechange = () => {
        const iceState = this.peerConnection?.iceConnectionState;
        console.log(`🧊 [WebRTC Player] ICE connection state: ${iceState}`);

        // ICE connected is also a valid connected state
        if (iceState === 'connected' || iceState === 'completed') {
          // Sometimes connectionState lags behind iceConnectionState
          setTimeout(() => {
            if (this.peerConnection?.connectionState === 'connected') {
              console.log('✅ [WebRTC Player] Connection established via ICE');
              clearTimeout(timeout);
              resolve();
            }
          }, 500);
        }
      };
    });
  }

  /**
   * Stop playing
   */
  stopPlaying(): void {
    console.log('⏹️ [WebRTC] Stopping player');

    // Set abort flag to signal any ongoing connection attempts to stop
    this.isAborting = true;

    if (this.peerConnection) {
      this.peerConnection.close();
      this.peerConnection = null;
    }

    if (this.remoteStream) {
      this.remoteStream.getTracks().forEach(track => track.stop());
      this.remoteStream = null;
    }

    console.log('✅ [WebRTC] Player stopped');
  }

  /**
   * Set callback for when stream is received
   */
  onStream(callback: (stream: MediaStream) => void): void {
    this.onStreamCallback = callback;
  }

  /**
   * Get the remote stream
   */
  getStream(): MediaStream | null {
    return this.remoteStream;
  }

  /**
   * Set callback for connection failures (disconnected, failed, closed)
   * This allows the reconnection manager to be notified immediately
   */
  onConnectionFailed(callback: () => void): void {
    this.onConnectionFailedCallback = callback;
  }
}
