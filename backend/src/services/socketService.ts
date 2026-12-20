import { Server as HTTPServer } from 'http';
import { Server, Socket } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import { verifyAccessToken } from '../utils/jwt';
import { tokenStillValid } from './tokenVersion';
import { logger } from '../utils/logger';
import { redisOptions } from '../config/redis';
import { initializeStudioSignaling } from '../socket/studioSignaling';
import { setSocketRef, socketRef } from './socketRef';
import { authOverlaySocket, joinOverlaySocket, overlayTokenOf } from '../socket/overlaySocket';
import { isAllowedOrigin } from '../middleware/origin';
import { socketHostAllowed, socketOnCustomHost } from '../middleware/customHost';
import { instrumentSocket } from './monitoring/sockets';
import { guardPayloads } from '../socket/payloadGuard';
import { authAudienceSocket, joinAudienceSocket, watchTokenOf } from '../socket/audienceSocket';
import { authReviewSocket, joinReviewSocket, reviewTokenOf } from '../socket/reviewSocket';

interface AuthedSocket extends Socket {
  userId?: string;
  userEmail?: string;
}

let io: Server;
let adapterClients: Redis[] = [];

/** Several instances share rooms and emits through Redis (also how a worker's emits reach browsers). */
function attachRedisAdapter(server: Server): void {
  try {
    const pubClient = new Redis(redisOptions());
    const subClient = pubClient.duplicate();
    server.adapter(createAdapter(pubClient, subClient));
    adapterClients = [pubClient, subClient];
    logger.info('Socket.io Redis adapter enabled');
  } catch (err) {
    logger.warn('Socket.io Redis adapter unavailable, using in-memory adapter', err as Error);
  }
}

/**
 * Worker role (src/worker.ts): no listening server and no clients, only the
 * Redis adapter, so job progress emitted here (io.to(room).emit) reaches the
 * browsers connected to the API instances.
 */
export function initializeEmitter(): Server {
  io = new Server();
  attachRedisAdapter(io);
  setSocketRef(io);
  logger.info('Socket.io emitter initialized (worker role)');
  return io;
}

/** Graceful shutdown: disconnect every socket (clients reconnect to another instance), then the adapter's Redis. */
export async function closeSocket(): Promise<void> {
  if (!io) return;
  await new Promise<void>((resolve) => { io.close(() => resolve()); });
  await Promise.all(adapterClients.map((c) => c.quit().catch(() => undefined)));
  adapterClients = [];
}

export function initializeSocket(httpServer: HTTPServer): Server {
  io = new Server(httpServer, {
    // Same allowlist as HTTP CORS (middleware/origin.ts: FRONTEND_URL, plus
    // localhost and private LAN addresses in development only).
    cors: {
      origin: (origin, callback) => callback(null, !origin || isAllowedOrigin(origin)),
      credentials: true,
    },
    // CORS covers polling only; a WebSocket upgrade from another site would
    // otherwise connect with the sign-in cookie (security review 2026-11-25).
    // A workspace's custom domain (middleware/customHost.ts): only from that verified host's own pages, cookie dropped.
    allowRequest: (req, callback) => {
      void socketHostAllowed(req).then((kind) => {
        if (kind !== 'own') { callback(null, kind === 'custom'); return; }
        const origin = req.headers.origin;
        callback(null, !origin || isAllowedOrigin(origin));
      });
    },
  });

  // First: every listener registered after this reports its errors with tags (services/monitoring/sockets.ts).
  io.use((socket: Socket, next) => { instrumentSocket(socket); next(); });

  io.use(async (socket: Socket, next) => {
    try {
      // On a custom domain only a watch page connects (no overlay link, no account).
      if (socketOnCustomHost(socket.request)) {
        const onCustom = watchTokenOf(socket);
        if (onCustom === null) return next(new Error('Authentication required'));
        const refused = await authAudienceSocket(socket, onCustom);
        return refused ? next(refused) : next();
      }
      // An overlay link page (OBS browser source) carries the link's secret, not an account.
      const overlay = overlayTokenOf(socket);
      if (overlay !== null) { const refused = await authOverlaySocket(socket, overlay); return refused ? next(refused) : next(); }
      // A webinar watch page (view-only audience) carries the registrant's watch link (socket/audienceSocket.ts).
      const watch = watchTokenOf(socket);
      if (watch !== null) { const refused = await authAudienceSocket(socket, watch); return refused ? next(refused) : next(); }
      // A review page (share link) carries the link's token: it only listens (socket/reviewSocket.ts).
      const review = reviewTokenOf(socket);
      if (review !== null) { const refused = await authReviewSocket(socket, review); return refused ? next(refused) : next(); }
      // Prefer the explicit handshake token (unambiguous); fall back to the
      // cookie. Cookie order is unreliable when a client-set and a server-set
      // accessToken cookie share a name, so it must not be the primary source.
      const cookie = socket.request.headers.cookie || '';
      const cookieMatch = cookie.match(/(?:^|;\s*)accessToken=([^;]+)/);
      const token = (socket.handshake.auth?.token as string | undefined) || cookieMatch?.[1];

      if (!token) return next(new Error('Authentication required'));

      const decoded = verifyAccessToken(token);
      // A staff "view as" sign-in is read only; a socket can change things, so it never connects.
      if (decoded.va) return next(new Error('View as is read only'));
      // An agent run's sign-in is for its REST routes only (utils/agentRoutes.ts), never a socket.
      if (decoded.agt) return next(new Error('Invalid or expired token'));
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
    if (joinReviewSocket(io, socket)) return;
    // Every event's payload is checked before any handler sees it (socket/eventRules.ts).
    guardPayloads(socket);
    if (joinAudienceSocket(io, socket)) return;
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

  attachRedisAdapter(io);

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
  // The same server: initializeSocket sets both. A check that runs its own server sets only the ref.
  return io ?? socketRef();
}
