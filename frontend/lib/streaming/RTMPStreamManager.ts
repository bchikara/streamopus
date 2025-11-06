/**
 * RTMP Stream Manager
 *
 * Handles streaming camera + audio + background effects to MediaMTX server via RTMP
 * Uses FFmpeg.wasm to composite video and encode to H.264
 */

import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';

export interface StreamConfig {
  sessionId: string;
  userId: string;
  userName: string;
  cameraDeviceId?: string;
  micDeviceId?: string;
  cameraEnabled: boolean;
  micEnabled: boolean;
  backgroundEffect?: {
    type: 'blur' | 'image' | 'none';
    value?: string; // blur amount or image URL
  };
}

export class RTMPStreamManager {
  private ffmpeg: FFmpeg;
  private isLoaded = false;
  private isStreaming = false;
  private streamConfig: StreamConfig | null = null;
  private mediaStream: MediaStream | null = null;
  private canvasStream: MediaStream | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private videoElement: HTMLVideoElement | null = null;
  private animationFrameId: number | null = null;
  private backgroundImage: HTMLImageElement | null = null;

  // MediaMTX server URL
  private readonly RTMP_SERVER = 'rtmp://localhost:1935';

  constructor() {
    this.ffmpeg = new FFmpeg();
  }

  /**
   * Load FFmpeg.wasm
   */
  async loadFFmpeg(): Promise<void> {
    if (this.isLoaded) return;

    console.log('📦 [RTMP] Loading FFmpeg.wasm...');

    try {
      const baseURL = 'https://unpkg.com/@ffmpeg/core@0.12.6/dist/esm';

      await this.ffmpeg.load({
        coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
        wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
      });

      this.isLoaded = true;
      console.log('✅ [RTMP] FFmpeg.wasm loaded successfully');
    } catch (error) {
      console.error('❌ [RTMP] Failed to load FFmpeg.wasm:', error);
      throw error;
    }
  }

  /**
   * Start streaming to RTMP server
   */
  async startStream(config: StreamConfig): Promise<void> {
    if (this.isStreaming) {
      console.warn('⚠️ [RTMP] Already streaming');
      return;
    }

    this.streamConfig = config;

    // Load FFmpeg if not already loaded
    if (!this.isLoaded) {
      await this.loadFFmpeg();
    }

    console.log('🎬 [RTMP] Starting stream with config:', config);

    try {
      // 1. Get media stream from camera/mic
      await this.setupMediaStream();

      // 2. Apply background effects
      await this.setupBackgroundProcessing();

      // 3. Stream to RTMP server
      await this.streamToRTMP();

      this.isStreaming = true;
      console.log('✅ [RTMP] Stream started successfully');
    } catch (error) {
      console.error('❌ [RTMP] Failed to start stream:', error);
      this.stopStream();
      throw error;
    }
  }

  /**
   * Set up media stream from camera and microphone
   */
  private async setupMediaStream(): Promise<void> {
    const constraints: MediaStreamConstraints = {
      video: this.streamConfig!.cameraEnabled ? {
        deviceId: this.streamConfig!.cameraDeviceId
          ? { ideal: this.streamConfig!.cameraDeviceId }
          : undefined,
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30 },
      } : false,
      audio: this.streamConfig!.micEnabled ? {
        deviceId: this.streamConfig!.micDeviceId
          ? { ideal: this.streamConfig!.micDeviceId }
          : undefined,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        sampleRate: 48000,
      } : false,
    };

    console.log('📹 [RTMP] Requesting media stream:', constraints);
    this.mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
    console.log('✅ [RTMP] Got media stream');
  }

  /**
   * Set up canvas for background processing
   */
  private async setupBackgroundProcessing(): Promise<void> {
    if (!this.mediaStream || !this.streamConfig!.cameraEnabled) {
      this.canvasStream = this.mediaStream;
      return;
    }

    const effect = this.streamConfig!.backgroundEffect;
    if (!effect || effect.type === 'none') {
      this.canvasStream = this.mediaStream;
      return;
    }

    console.log('🎨 [RTMP] Setting up background processing:', effect);

    // Create canvas
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1920;
    this.canvas.height = 1080;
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
      console.log('✅ [RTMP] Background image loaded');
    }

    // Start processing frames
    this.processFrame();

    // Create stream from canvas
    this.canvasStream = this.canvas.captureStream(30);

    // Add audio track from original stream if present
    const audioTracks = this.mediaStream.getAudioTracks();
    if (audioTracks.length > 0) {
      this.canvasStream.addTrack(audioTracks[0]);
    }

    console.log('✅ [RTMP] Background processing set up');
  }

  /**
   * Process video frames with background effects
   */
  private processFrame = (): void => {
    if (!this.canvas || !this.ctx || !this.videoElement || !this.streamConfig) {
      return;
    }

    const effect = this.streamConfig.backgroundEffect;

    // Draw background
    if (effect?.type === 'blur') {
      // Draw video with blur effect
      this.ctx.filter = `blur(${effect.value || 10}px)`;
      this.ctx.drawImage(this.videoElement, 0, 0, this.canvas.width, this.canvas.height);
      this.ctx.filter = 'none';

      // Draw original video in center (you might want to add person segmentation here)
      this.ctx.drawImage(this.videoElement, 0, 0, this.canvas.width, this.canvas.height);
    } else if (effect?.type === 'image' && this.backgroundImage) {
      // Draw background image
      this.ctx.drawImage(this.backgroundImage, 0, 0, this.canvas.width, this.canvas.height);

      // Draw video on top (you might want to add person segmentation here)
      this.ctx.drawImage(this.videoElement, 0, 0, this.canvas.width, this.canvas.height);
    } else {
      // No effect - just draw video
      this.ctx.drawImage(this.videoElement, 0, 0, this.canvas.width, this.canvas.height);
    }

    this.animationFrameId = requestAnimationFrame(this.processFrame);
  };

  private mediaRecorder: MediaRecorder | null = null;
  private socket: any = null; // Socket.IO socket

  /**
   * Stream processed video to RTMP server via backend relay
   */
  private async streamToRTMP(): Promise<void> {
    if (!this.canvasStream) {
      throw new Error('No stream to send to RTMP');
    }

    const streamKey = `studio_${this.streamConfig!.sessionId}_${this.streamConfig!.userId}`;
    console.log(`📤 [RTMP] Streaming to backend relay`);

    // Import socket dynamically (assumes socket is available globally or passed in)
    // For now, we'll need to pass socket to the manager
    if (!this.socket) {
      throw new Error('Socket.IO not available. Please call setSocket() first.');
    }

    // Emit start stream event to backend
    this.socket.emit('start-rtmp-stream', {
      sessionId: this.streamConfig!.sessionId,
      userId: this.streamConfig!.userId,
      userName: this.streamConfig!.userName,
    });

    // Wait for confirmation
    await new Promise<void>((resolve, reject) => {
      this.socket.once('stream-started', () => {
        console.log('✅ [RTMP] Backend relay started');
        resolve();
      });

      this.socket.once('stream-error', (data: { error: string }) => {
        console.error('❌ [RTMP] Backend relay error:', data.error);
        reject(new Error(data.error));
      });

      // Timeout after 10 seconds
      setTimeout(() => reject(new Error('Stream start timeout')), 10000);
    });

    // Create MediaRecorder to capture stream
    this.mediaRecorder = new MediaRecorder(this.canvasStream, {
      mimeType: 'video/webm;codecs=vp8,opus',
      videoBitsPerSecond: 2500000, // 2.5 Mbps
      audioBitsPerSecond: 128000, // 128 kbps
    });

    // Send data chunks to backend
    this.mediaRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        // Convert Blob to ArrayBuffer and send to backend
        event.data.arrayBuffer().then((buffer) => {
          this.socket.emit('stream-data', buffer);
        });
      }
    };

    this.mediaRecorder.onerror = (error) => {
      console.error('❌ [RTMP] MediaRecorder error:', error);
    };

    this.mediaRecorder.onstop = () => {
      console.log('⏹️ [RTMP] MediaRecorder stopped');
      this.socket.emit('stop-rtmp-stream');
    };

    // Start recording with small timeslices for low latency
    this.mediaRecorder.start(100); // Send data every 100ms

    console.log('✅ [RTMP] MediaRecorder started, sending to backend');
  }

  /**
   * Set Socket.IO socket (must be called before startStream)
   */
  setSocket(socket: any): void {
    this.socket = socket;
  }

  /**
   * Stop streaming
   */
  stopStream(): void {
    console.log('⏹️ [RTMP] Stopping stream');

    // Stop MediaRecorder
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
      this.mediaRecorder = null;
    }

    // Stop animation frame
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }

    // Stop media tracks
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach(track => track.stop());
      this.mediaStream = null;
    }

    if (this.canvasStream) {
      this.canvasStream.getTracks().forEach(track => track.stop());
      this.canvasStream = null;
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

    this.isStreaming = false;
    this.streamConfig = null;

    console.log('✅ [RTMP] Stream stopped');
  }

  /**
   * Get the processed stream (for local preview)
   */
  getStream(): MediaStream | null {
    return this.canvasStream || this.mediaStream;
  }

  /**
   * Check if streaming
   */
  isStreamingActive(): boolean {
    return this.isStreaming;
  }

  /**
   * Update background effect on the fly
   */
  async updateBackgroundEffect(effect: StreamConfig['backgroundEffect']): Promise<void> {
    if (!this.streamConfig) return;

    this.streamConfig.backgroundEffect = effect;

    // Reload background image if needed
    if (effect?.type === 'image' && effect.value) {
      this.backgroundImage = new Image();
      this.backgroundImage.crossOrigin = 'anonymous';
      this.backgroundImage.src = effect.value;
      await new Promise((resolve) => {
        this.backgroundImage!.onload = resolve;
      });
      console.log('✅ [RTMP] Background image updated');
    }
  }

  /**
   * Toggle camera
   */
  toggleCamera(enabled: boolean): void {
    if (!this.mediaStream) return;

    const videoTrack = this.mediaStream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.enabled = enabled;
      if (this.streamConfig) {
        this.streamConfig.cameraEnabled = enabled;
      }
      console.log(`📹 [RTMP] Camera ${enabled ? 'ON' : 'OFF'}`);
    }
  }

  /**
   * Toggle microphone
   */
  toggleMicrophone(enabled: boolean): void {
    if (!this.mediaStream) return;

    const audioTrack = this.mediaStream.getAudioTracks()[0];
    if (audioTrack) {
      audioTrack.enabled = enabled;
      if (this.streamConfig) {
        this.streamConfig.micEnabled = enabled;
      }
      console.log(`🎤 [RTMP] Microphone ${enabled ? 'ON' : 'OFF'}`);
    }
  }
}
