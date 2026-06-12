import { Server as HTTPServer } from 'http';
import { Server, Socket } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import { verifyAccessToken } from '../utils/jwt';
import { logger } from '../utils/logger';
import { initializeStudioSignaling } from '../socket/studioSignaling';

interface AuthedSocket extends Socket {
  userId?: string;
  userEmail?: string;
}

interface TranscriptProgressPayload {
  userId?: string;
  [key: string]: unknown;
}

let io: Server;

export function initializeSocket(httpServer: HTTPServer): Server {
  io = new Server(httpServer, {
    cors: {
      origin: process.env.FRONTEND_URL || 'http://localhost:3000',
      credentials: true,
    },
  });

  io.use((socket: Socket, next) => {
    try {
      const cookie = socket.request.headers.cookie || '';
      const cookieMatch = cookie.match(/(?:^|;\s*)accessToken=([^;]+)/);
      const token = cookieMatch?.[1] || (socket.handshake.auth?.token as string | undefined);

      if (!token) return next(new Error('Authentication required'));

      const decoded = verifyAccessToken(token);
      (socket as AuthedSocket).userId = decoded.userId;
      (socket as AuthedSocket).userEmail = decoded.email;
      next();
    } catch {
      next(new Error('Invalid or expired token'));
    }
  });

  io.on('connection', (socket: Socket) => {
    logger.debug('Socket connected', { socketId: socket.id, userId: (socket as AuthedSocket).userId });

    socket.on('disconnect', () => {
      logger.debug('Socket disconnected', { socketId: socket.id });
    });

    socket.on('join-user-room', (userId: string) => {
      if ((socket as AuthedSocket).userId !== userId) return;
      socket.join(`user:${userId}`);
    });

    // Whisper service emits transcript-progress to this socket; relay to the owning user's room.
    socket.on('transcript-progress', (data: TranscriptProgressPayload) => {
      const targetUserId = data.userId || (socket as AuthedSocket).userId;
      if (targetUserId) {
        io.to(`user:${targetUserId}`).emit('transcript-progress', data);
      } else {
        io.emit('transcript-progress', data);
      }
    });
  });

  try {
    const redisHost = process.env.REDIS_HOST || 'localhost';
    const redisPort = parseInt(process.env.REDIS_PORT || '6379');
    const pubClient = new Redis({ host: redisHost, port: redisPort });
    const subClient = pubClient.duplicate();
    io.adapter(createAdapter(pubClient, subClient));
    logger.info('Socket.io Redis adapter enabled');
  } catch (err) {
    logger.warn('Socket.io Redis adapter unavailable, using in-memory adapter', err as Error);
  }

  initializeStudioSignaling(io);

  logger.info('Socket.io initialized');
  return io;
}

export function getIO(): Server {
  if (!io) throw new Error('Socket.io not initialized');
  return io;
}

/**
 * Socket.io accessor that never throws — returns null when uninitialized.
 * Background jobs (extraction, waveform, transcription) emit progress as a
 * best-effort UI nicety; a missing/uninitialized io must NEVER fail the job.
 * Prefer this over getIO() anywhere outside the request/connection lifecycle.
 */
export function getIOSafe(): Server | null {
  return io ?? null;
}
