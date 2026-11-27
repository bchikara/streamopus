import { Server as HTTPServer } from 'http';
import { Server, Socket } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import { verifyAccessToken } from '../utils/jwt';
import { tokenStillValid } from './tokenVersion';
import { logger } from '../utils/logger';
import { initializeStudioSignaling } from '../socket/studioSignaling';
import { setSocketRef } from './socketRef';
import { authOverlaySocket, joinOverlaySocket, overlayTokenOf } from '../socket/overlaySocket';
import { instrumentSocket } from './monitoring/sockets';

interface AuthedSocket extends Socket {
  userId?: string;
  userEmail?: string;
}

let io: Server;

export function initializeSocket(httpServer: HTTPServer): Server {
  io = new Server(httpServer, {
    cors: {
      // Reflect the requesting origin in dev so LAN IPs (10.x / 192.168.x) and
      // localhost all connect — a single fixed FRONTEND_URL blocked the ws
      // upgrade from any other dev origin. Production should pin FRONTEND_URL.
      origin: (origin, callback) => {
        const allowed = (process.env.FRONTEND_URL || 'http://localhost:3000').split(',').map((s) => s.trim());
        if (!origin) return callback(null, true); // non-browser / same-origin
        if (allowed.includes(origin)) return callback(null, true);
        // Dev convenience: allow any localhost or private-LAN origin on :3000.
        if (/^https?:\/\/(localhost|127\.0\.0\.1|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)[^/]*$/.test(origin)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: true,
    },
  });

  // First: every listener registered after this reports its errors with tags (services/monitoring/sockets.ts).
  io.use((socket: Socket, next) => { instrumentSocket(socket); next(); });

  io.use(async (socket: Socket, next) => {
    try {
      // An overlay link page (OBS browser source) carries the link's secret, not an account.
      const overlay = overlayTokenOf(socket);
      if (overlay !== null) { const refused = await authOverlaySocket(socket, overlay); return refused ? next(refused) : next(); }
      // Prefer the explicit handshake token (unambiguous); fall back to the
      // cookie. Cookie order is unreliable when a client-set and a server-set
      // accessToken cookie share a name, so it must not be the primary source.
      const cookie = socket.request.headers.cookie || '';
      const cookieMatch = cookie.match(/(?:^|;\s*)accessToken=([^;]+)/);
      const token = (socket.handshake.auth?.token as string | undefined) || cookieMatch?.[1];

      if (!token) return next(new Error('Authentication required'));

      const decoded = verifyAccessToken(token);
      if (!(await tokenStillValid(decoded.userId, decoded.tv))) return next(new Error('Invalid or expired token'));
      (socket as AuthedSocket).userId = decoded.userId;
      // Also on socket.data so room-wide lookups (fetchSockets, which crosses
      // the Redis adapter) can tell who each socket belongs to.
      socket.data.userId = decoded.userId;
      (socket as AuthedSocket).userEmail = decoded.email;
      next();
    } catch {
      next(new Error('Invalid or expired token'));
    }
  });

  io.on('connection', (socket: Socket) => {
    if (joinOverlaySocket(socket)) return;
    logger.debug('Socket connected', { socketId: socket.id, userId: (socket as AuthedSocket).userId });

    socket.on('disconnect', () => {
      logger.debug('Socket disconnected', { socketId: socket.id });
    });

    socket.on('join-user-room', (userId: string) => {
      if ((socket as AuthedSocket).userId !== userId) return;
      socket.join(`user:${userId}`);
    });

    // Transcription progress reaches people through the server's webhook
    // (controllers/transcriptionController), never relayed from one client to another.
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

  setSocketRef(io);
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
