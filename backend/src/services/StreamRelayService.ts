/**
 * Stream Relay Service
 *
 * Receives WebRTC or WebSocket streams from browsers and relays them to MediaMTX via RTMP
 */

import { spawn, ChildProcess } from 'child_process';
import { Server as SocketIOServer, Socket } from 'socket.io';

interface StreamSession {
  sessionId: string;
  userId: string;
  userName: string;
  ffmpegProcess: ChildProcess | null;
  streamKey: string;
}

export class StreamRelayService {
  private sessions: Map<string, StreamSession> = new Map();
  private readonly RTMP_SERVER = 'rtmp://localhost:1935';

  constructor(private io: SocketIOServer) {
    this.setupSocketHandlers();
  }

  private setupSocketHandlers(): void {
    this.io.on('connection', (socket: Socket) => {
      console.log(`🔌 [StreamRelay] Client connected: ${socket.id}`);

      // Handle stream start
      socket.on('start-rtmp-stream', (data: {
        sessionId: string;
        userId: string;
        userName: string;
      }) => {
        this.startStream(socket, data);
      });

      // Handle incoming stream data
      socket.on('stream-data', (chunk: Buffer) => {
        this.handleStreamData(socket.id, chunk);
      });

      // Handle stream stop
      socket.on('stop-rtmp-stream', () => {
        this.stopStream(socket.id);
      });

      // Handle disconnect
      socket.on('disconnect', () => {
        console.log(`🔌 [StreamRelay] Client disconnected: ${socket.id}`);
        this.stopStream(socket.id);
      });
    });
  }

  /**
   * Start streaming session
   */
  private startStream(
    socket: Socket,
    data: { sessionId: string; userId: string; userName: string }
  ): void {
    const { sessionId, userId, userName } = data;
    const streamKey = `studio_${sessionId}_${userId}`;
    const rtmpUrl = `${this.RTMP_SERVER}/${streamKey}`;

    console.log(`🎬 [StreamRelay] Starting stream for ${userName} to ${rtmpUrl}`);

    // Spawn FFmpeg process to receive WebM from browser and stream to RTMP
    const ffmpegProcess = spawn('ffmpeg', [
      // Input from stdin (WebM format from browser MediaRecorder)
      '-i', 'pipe:0',
      '-re', // Read input at native frame rate

      // Video codec settings
      '-c:v', 'libx264', // H.264 codec
      '-preset', 'ultrafast', // Low latency
      '-tune', 'zerolatency',
      '-profile:v', 'baseline',
      '-pix_fmt', 'yuv420p',
      '-b:v', '2500k', // Video bitrate
      '-maxrate', '2500k',
      '-bufsize', '5000k',
      '-g', '60', // Keyframe interval (2 seconds at 30fps)
      '-r', '30', // Frame rate

      // Audio codec settings
      '-c:a', 'aac', // AAC codec
      '-b:a', '128k', // Audio bitrate
      '-ar', '48000', // Sample rate

      // Output format
      '-f', 'flv', // FLV for RTMP
      rtmpUrl,
    ]);

    // Handle FFmpeg output
    ffmpegProcess.stdout.on('data', (data) => {
      console.log(`📹 [FFmpeg ${userName}] ${data}`);
    });

    ffmpegProcess.stderr.on('data', (data) => {
      // FFmpeg writes progress to stderr
      const message = data.toString();
      if (!message.includes('frame=') && !message.includes('time=')) {
        console.log(`📹 [FFmpeg ${userName}] ${message}`);
      }
    });

    ffmpegProcess.on('error', (error) => {
      console.error(`❌ [FFmpeg ${userName}] Error:`, error);
      socket.emit('stream-error', { error: error.message });
    });

    ffmpegProcess.on('close', (code) => {
      console.log(`⏹️ [FFmpeg ${userName}] Exited with code ${code}`);
      this.sessions.delete(socket.id);
      socket.emit('stream-ended');
    });

    // Store session
    this.sessions.set(socket.id, {
      sessionId,
      userId,
      userName,
      ffmpegProcess,
      streamKey,
    });

    socket.emit('stream-started', { streamKey, rtmpUrl });
    console.log(`✅ [StreamRelay] Stream started for ${userName}`);
  }

  /**
   * Handle incoming stream data chunks
   */
  private handleStreamData(socketId: string, chunk: Buffer): void {
    const session = this.sessions.get(socketId);
    if (!session || !session.ffmpegProcess) {
      console.warn(`⚠️ [StreamRelay] No active session for ${socketId}`);
      return;
    }

    // Write chunk to FFmpeg stdin
    try {
      session.ffmpegProcess.stdin?.write(chunk);
    } catch (error) {
      console.error(`❌ [StreamRelay] Error writing to FFmpeg:`, error);
    }
  }

  /**
   * Stop streaming session
   */
  private stopStream(socketId: string): void {
    const session = this.sessions.get(socketId);
    if (!session) return;

    console.log(`⏹️ [StreamRelay] Stopping stream for ${session.userName}`);

    if (session.ffmpegProcess) {
      // Close stdin to signal end of stream
      session.ffmpegProcess.stdin?.end();

      // Kill process after a delay if it doesn't exit gracefully
      setTimeout(() => {
        if (session.ffmpegProcess && !session.ffmpegProcess.killed) {
          session.ffmpegProcess.kill('SIGTERM');
        }
      }, 5000);
    }

    this.sessions.delete(socketId);
    console.log(`✅ [StreamRelay] Stream stopped for ${session.userName}`);
  }

  /**
   * Get all active stream keys for a session
   */
  getSessionStreams(sessionId: string): string[] {
    const streams: string[] = [];

    this.sessions.forEach((session) => {
      if (session.sessionId === sessionId) {
        streams.push(session.streamKey);
      }
    });

    return streams;
  }

  /**
   * Clean up all sessions
   */
  cleanup(): void {
    console.log('🧹 [StreamRelay] Cleaning up all sessions');

    this.sessions.forEach((session, socketId) => {
      this.stopStream(socketId);
    });

    this.sessions.clear();
  }
}
