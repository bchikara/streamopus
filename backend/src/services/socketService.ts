import { Server as HTTPServer } from 'http';
import { Server, Socket } from 'socket.io';
import { initializeStudioSignaling } from '../socket/studioSignaling';
import { StreamRelayService } from './StreamRelayService';

let io: Server;
let streamRelay: StreamRelayService;

export function initializeSocket(httpServer: HTTPServer): Server {
  io = new Server(httpServer, {
    cors: {
      origin: process.env.FRONTEND_URL || 'http://localhost:3000',
      credentials: true,
    },
  });

  io.on('connection', (socket: Socket) => {
    console.log(`🔌 Client connected: ${socket.id}`);

    socket.on('disconnect', () => {
      console.log(`🔌 Client disconnected: ${socket.id}`);
    });

    // Allow clients to join room for their user
    socket.on('join-user-room', (userId: string) => {
      socket.join(`user:${userId}`);
      console.log(`👤 Socket ${socket.id} joined room: user:${userId}`);
    });

    // Listen for transcript-progress from transcription service and broadcast to all clients
    socket.on('transcript-progress', (data: any) => {
      console.log(`📡 [BACKEND] Received transcript-progress from ${socket.id}:`, {
        recordingId: data.recordingId,
        progress: data.progress,
        status: data.status,
        fullData: data
      });
      // Broadcast to all connected clients (including frontend)
      io.emit('transcript-progress', data);
      console.log(`📤 [BACKEND] Broadcasted transcript-progress to all clients`);
    });
  });

  // Initialize studio WebRTC signaling
  initializeStudioSignaling(io);

  // Initialize RTMP stream relay service
  streamRelay = new StreamRelayService(io);
  console.log('✅ Stream relay service initialized');

  console.log('✅ Socket.io initialized');
  return io;
}

export function getIO(): Server {
  if (!io) {
    throw new Error('Socket.io not initialized');
  }
  return io;
}
