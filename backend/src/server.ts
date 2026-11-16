// Monitoring first, so it sees everything that loads after it.
import { monitoringOn, Sentry } from './services/monitoring';
import { env } from './config/env';

import { startInviteReminders } from './services/inviteReminders';
import { startStreamUsage } from './services/usage';
import { healthReport } from './services/healthChecks';
import { startDailyBackup } from './queues/backupQueue';
import usageRoutes from './routes/usageRoutes';
import express, { Application, Request, Response } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import http from 'http';
import https from 'https';
import fs from 'fs';
import path from 'path';

import { connectDatabase } from './config/database';
import { logger } from './utils/logger';
import { protect } from './middleware/authMiddleware';
import { errorHandler, notFound } from './middleware/errorHandler';
import { requestLogger, requestId, securityHeaders } from './middleware/logger';
import { setupGraphQLServer } from './graphql/server';
import { initializeSocket } from './services/socketService';
import { serverAdapter as bullBoardAdapter } from './config/bullBoard';

import authRoutes from './routes/authRoutes';
import oauthRoutes from './routes/oauthRoutes';
import userRoutes from './routes/userRoutes';
import contactRoutes from './routes/contactRoutes';
import sessionRoutes from './routes/sessionRoutes';
import streamRoutes from './routes/streamRoutes';
import uploadRoutes from './routes/uploadRoutes';
import backgroundRoutes from './routes/backgroundRoutes';
import transcriptionRoutes from './routes/transcriptionRoutes';
import livekitRoutes from './routes/livekitRoutes';
import projectRoutes from './routes/projectRoutes';
import recordingRoutes from './routes/recordingRoutes';
import clipRoutes from './routes/clipRoutes';
import libraryRoutes from './routes/libraryRoutes';
import setupRoutes from './routes/setupRoutes';
import brandRoutes from './routes/brandRoutes';
import templateRoutes from './routes/templateRoutes';
import voiceRoutes from './routes/voiceRoutes';
import transcriptRoutes from './routes/transcriptRoutes';
import editRoutes from './routes/editRoutes';
import exportRoutes from './routes/exportRoutes';

// Queue initialisation — side-effect imports register Bull processors
import './queues/audioExtractionQueue';
import './queues/transcriptionQueue';
import './queues/audioTranslationQueue';
import './queues/waveformQueue';
import './queues/recordingProcessingQueue';
import './queues/clipDetectionQueue';
import './queues/clipRenderQueue';
import './queues/takeAssemblyQueue';
import './queues/programRecordingQueue';

const USE_HTTPS = env.USE_HTTPS;
const PORT = env.PORT;
const ADMIN_USER_ID = env.ADMIN_USER_ID;

const app: Application = express();
// Behind a load balancer, read the visitor's address from it (rate limits key on it).
if (env.TRUST_PROXY > 0) app.set('trust proxy', env.TRUST_PROXY);

// ── HTTP/HTTPS server ────────────────────────────────────────────────────────

let httpServer: http.Server | https.Server;

if (USE_HTTPS) {
  const certPath = path.join(__dirname, '../../certs/cert.pem');
  const keyPath = path.join(__dirname, '../../certs/key.pem');

  if (fs.existsSync(certPath) && fs.existsSync(keyPath)) {
    httpServer = https.createServer(
      { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) },
      app
    );
    logger.info('HTTPS mode enabled');
  } else {
    logger.warn('HTTPS requested but certificates not found — falling back to HTTP');
    httpServer = http.createServer(app);
  }
} else {
  httpServer = http.createServer(app);
}

connectDatabase();

// ── Middleware ────────────────────────────────────────────────────────────────

app.use(securityHeaders);
app.use(requestId);

const ALLOWED_ORIGINS = [
  env.FRONTEND_URL,
  'http://localhost:3001',
  'http://localhost:3002',
];

app.use(cors({
  origin: (origin, callback) => {
    const isLocalhost = origin != null && (
      origin.startsWith('http://localhost:') ||
      origin.startsWith('https://localhost:')
    );
    const isLocalNetwork = env.NODE_ENV !== 'production' && origin != null && (
      /^https?:\/\/192\.168\.\d{1,3}\.\d{1,3}(:\d+)?$/.test(origin) ||
      /^https?:\/\/10\.\d{1,3}\.\d{1,3}\.\d{1,3}(:\d+)?$/.test(origin) ||
      /^https?:\/\/172\.(1[6-9]|2[0-9]|3[0-1])\.\d{1,3}\.\d{1,3}(:\d+)?$/.test(origin)
    );

    if (!origin || ALLOWED_ORIGINS.includes(origin) || isLocalhost || isLocalNetwork) {
      callback(null, true);
    } else {
      logger.warn('CORS blocked', { origin });
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());
// Stored files are only ever media: never let a browser run one as a page.
app.use('/uploads', express.static('uploads', {
  setHeaders: (res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  },
}));

if (env.NODE_ENV !== 'production') {
  app.use(requestLogger);
}

// ── Health check ──────────────────────────────────────────────────────────────

// Liveness: the process answers. Readiness: core dependencies work (load balancers use this).
app.get('/health/live', (_req: Request, res: Response) => { res.json({ ok: true }); });
app.get('/health', async (_req: Request, res: Response) => {
  const report = await healthReport();
  res.status(report.ok ? 200 : 503).json({ success: report.ok, ...report, timestamp: new Date().toISOString() });
});

// ── Route mounting ────────────────────────────────────────────────────────────

async function startServer(): Promise<http.Server | https.Server> {
  initializeSocket(httpServer);
  await setupGraphQLServer(app, httpServer);

  app.use('/api/auth', authRoutes);
  app.use('/api/oauth', oauthRoutes);
  app.use('/api/user', userRoutes);
  app.use('/api/contact', contactRoutes);
  app.use('/api/sessions', sessionRoutes);
  app.use('/api/stream', streamRoutes);
  app.use('/api/upload', uploadRoutes);
  app.use('/api/backgrounds', backgroundRoutes);
  app.use('/api/transcription', transcriptionRoutes);
  app.use('/api/livekit', livekitRoutes);
  app.use('/api/projects', projectRoutes);
  app.use('/api/recordings', recordingRoutes);
  app.use('/api/voices', voiceRoutes);
  app.use('/api/transcripts', transcriptRoutes);
  app.use('/api/clips', clipRoutes);
  app.use('/api/library', libraryRoutes);
  app.use('/api/usage', usageRoutes);
  app.use('/api/setups', setupRoutes);
  app.use('/api/brands', brandRoutes);
  app.use('/api/templates', templateRoutes);
  app.use('/api/edits', editRoutes);
  app.use('/api/exports', exportRoutes);

  app.use('/admin/queues', protect, (req, res, next) => {
    if (env.NODE_ENV === 'production' && ADMIN_USER_ID && req.user?.userId !== ADMIN_USER_ID) {
      return res.status(403).json({ error: 'Forbidden' });
    }
    next();
  }, bullBoardAdapter.getRouter());

  app.use(notFound);
  if (monitoringOn) Sentry.setupExpressErrorHandler(app);
  app.use(errorHandler);

  return httpServer;
}

startServer()
  .then((server) => {
    startInviteReminders();
    startStreamUsage();
    void startDailyBackup().catch((e: Error) => logger.error('Backup schedule failed', e));
    server.listen(PORT, () => {
      const protocol = USE_HTTPS ? 'https' : 'http';
      logger.info(`Server started on ${protocol}://localhost:${PORT}`, {
        env: env.NODE_ENV,
        frontendUrl: env.FRONTEND_URL,
      });
    });
  })
  .catch((error: Error) => {
    logger.error('Server failed to start', error);
    process.exit(1);
  });

process.on('unhandledRejection', (err: Error) => {
  logger.error('Unhandled promise rejection', err);
  process.exit(1);
});

process.on('uncaughtException', (err: Error) => {
  logger.error('Uncaught exception', err);
  process.exit(1);
});

export default app;
