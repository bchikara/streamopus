// Monitoring first, so it sees everything that loads after it.
import { monitoringOn, Sentry } from './services/monitoring';
import { env } from './config/env';

import { startInviteReminders } from './services/inviteReminders';
import { startUploadWatch } from './services/uploadNotice';
import { startRetentionSweeps } from './services/retention';
import { startEngager } from './services/engage/engine';
import { startStreamUsage } from './services/usage';
import { pushLiveState } from './services/liveStreams';
import { livenessReport, readinessReport } from './services/healthChecks';
import type { ReadyReport } from './services/health/aggregate';
import { countResponses } from './middleware/responseCounter';
import { startDailyBackup } from './queues/backupQueue';
import usageRoutes from './routes/usageRoutes';
import aiAvatarRoutes from './routes/aiAvatarRoutes';
import aiProviderRoutes from './routes/aiProviderRoutes';
import { logAiProviders } from './services/aiProviders';
import { logSocialSetup } from './services/social/config';
import billingRoutes from './routes/billingRoutes';
import { stripeWebhook } from './controllers/billingController';
import { connectWebhook } from './controllers/paymentsController';
import payoutRoutes from './routes/payoutRoutes';
import multipartRoutes from './routes/multipartRoutes';
import phoneUploadRoutes from './routes/phoneUploadRoutes';
import urlImportRoutes from './routes/urlImportRoutes';
import uploadsFiles from './routes/uploadsFiles';
import { secretWarnings } from './config/secrets';
import { migrateWatchTokens } from './services/watchTokenMigration';
import { settleDuplicateLiveMeetings } from './services/meetingLiveDedupe';
import express, { Application, Request, Response } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { noOperators } from './middleware/noOperators';
import http from 'http';
import https from 'https';
import fs from 'fs';
import path from 'path';

import { connectDatabase } from './config/database';
import { logger } from './utils/logger';
import { protect } from './middleware/authMiddleware';
import { errorHandler, notFound } from './middleware/errorHandler';
import { requestLogger, requestId, securityHeaders } from './middleware/logger';
import { isAllowedOrigin, rejectCrossSite } from './middleware/origin';
import { getIOSafe, initializeSocket } from './services/socketService';
import { serverAdapter as bullBoardAdapter } from './config/bullBoard';

import authRoutes from './routes/authRoutes';
import oauthRoutes from './routes/oauthRoutes';
import userRoutes from './routes/userRoutes';
import contactRoutes from './routes/contactRoutes';
import emailRoutes, { emailPreviewRouter } from './routes/emailRoutes';
import streamChatRoutes, { streamChatDevRouter } from './routes/streamChatRoutes';
import supportRoutes from './routes/supportRoutes';
import { getStatus } from './controllers/statusController';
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
import overlayRoutes from './routes/overlayRoutes';
import brandRoutes from './routes/brandRoutes';
import templateRoutes from './routes/templateRoutes';
import voiceRoutes from './routes/voiceRoutes';
import transcriptRoutes from './routes/transcriptRoutes';
import editRoutes from './routes/editRoutes';
import captionStyleRoutes from './routes/captionStyleRoutes';
import thumbnailRoutes from './routes/thumbnailRoutes';
import editSoundRoutes from './routes/editSoundRoutes';
import assetRoutes from './routes/assetRoutes';
import editLookRoutes from './routes/editLookRoutes';
import editTemplateRoutes from './routes/editTemplateRoutes';
import trackRoutes from './routes/trackRoutes';
import exportRoutes from './routes/exportRoutes';
import onboardingRoutes from './routes/onboardingRoutes';
import analyticsRoutes from './routes/analyticsRoutes';
import notificationRoutes from './routes/notificationRoutes';
import commentRoutes from './routes/commentRoutes';
import shareRoutes from './routes/shareRoutes';
import reviewRoutes from './routes/reviewRoutes';
import workspaceRoutes from './routes/workspaceRoutes';
import webinarRoutes from './routes/webinarRoutes';
import approvalRoutes from './routes/approvalRoutes';
import { podcastFeedRouter, podcastRouter } from './routes/podcastRoutes';
import quoteRoutes from './routes/quoteRoutes';
import meetingRoutes from './routes/meetingRoutes';
import socialRoutes from './routes/socialRoutes';
import connectorRoutes from './routes/connectorRoutes';
import engageRoutes from './routes/engageRoutes';
import alertSourceRoutes from './routes/alertSourceRoutes';
import developerRoutes from './routes/developerRoutes';
import v1Routes from './routes/v1Routes';
import { startAlertSourceSweep } from './services/alerts/sources/wiring';

// Queue initialisation — side-effect imports register Bull processors
import './queues/audioExtractionQueue';
import './queues/transcriptionQueue';
import './queues/audioTranslationQueue';
import './queues/waveformQueue';
import './queues/recordingProcessingQueue';
import './queues/clipDetectionQueue';
import './queues/clipRenderQueue';
import './queues/quoteVideoQueue';
import './queues/takeAssemblyQueue';
import './queues/programRecordingQueue';
import './queues/backupCopyQueue';
import './queues/mediaPrepareQueue';
import './queues/urlImportQueue';
import './queues/multitrackSyncQueue';
// Also loaded by their controllers; listed so every queue is registered for /health/ready from boot.
import './queues/podcastQueue';
import './queues/editExportQueue';
import './queues/footageQueue';
import './queues/cleanSoundQueue';
import './queues/audioEnhanceQueue';
import './queues/aiAvatarQueue';
import './queues/backupQueue';
import { recoverSocialPosts } from './queues/socialPublishQueue';
import { recoverWebhookDeliveries } from './queues/webhookQueue';
import { recoverMeetingReminders } from './queues/meetingReminderQueue';
import { recoverPublisher } from './queues/publisherQueue';
import { startMetricsSweep } from './queues/socialMetricsQueue';
import { startExportRecovery } from './queues/editExportQueue';
import { recoverTranscripts } from './services/transcriptRecovery';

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
// 5xx rate for /health/ready signals and the alert in docs/OPS_MONITORING.md.
app.use(countResponses);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || isAllowedOrigin(origin)) return callback(null, true);
    // Not an error: the browser simply gets no access. A cookie-signed change from
    // that site is then refused by rejectCrossSite with a clear 403.
    logger.warn('CORS blocked', { origin });
    callback(null, false);
  },
  credentials: true,
  // The thumbnail designer reads its fit and contrast notes from this header (controllers/thumbnailController.ts).
  exposedHeaders: ['X-Thumb-Info'],
}));

// Stripe signs the exact bytes it sends, so its webhook reads the raw body, before the JSON parser.
app.post('/api/billing/webhook', express.raw({ type: '*/*', limit: '1mb' }), (req, res, next) => { stripeWebhook(req, res).catch(next); });
app.post('/api/payments/webhook', express.raw({ type: '*/*', limit: '1mb' }), (req, res, next) => { connectWebhook(req, res).catch(next); });
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());
// No Mongo operators from the outside ({"$ne": null} in place of a token).
app.use(noOperators);
// After cookies are read: a cookie-signed change from another site is refused.
app.use(rejectCrossSite);
// Only camera backgrounds (public) and a person's own AI voice; the rest of the folder is never served (routes/uploadsFiles.ts).
app.use('/uploads', uploadsFiles);

if (env.NODE_ENV !== 'production') {
  app.use(requestLogger);
}

// ── Health check ──────────────────────────────────────────────────────────────

// Liveness: the process answers. Readiness: core dependencies work (load balancers use this).
// emailOutbox: browser tests check it before anything that sends mail (e2e/invites.spec.ts).
app.get('/health/live', (_req: Request, res: Response) => { res.json({ ...livenessReport(), ...(env.EMAIL_MODE === 'outbox' ? { emailOutbox: true } : {}) }); });
// Readiness: 503 only when a hard dependency (database, Redis, storage) is down; queues, workers and
// soft services are reported for alerting (services/health/aggregate.ts, docs/OPS_MONITORING.md).
// Cached briefly: each report touches Redis, LiveKit, storage, three services and every queue, and the route is public.
let lastHealth: { at: number; report: ReadyReport } | null = null;
const ready = async (_req: Request, res: Response) => {
  if (!lastHealth || Date.now() - lastHealth.at > 10_000) lastHealth = { at: Date.now(), report: await readinessReport() };
  const { report } = lastHealth;
  // core/services: the older field names, kept for anything already reading /health.
  res.status(report.ok ? 200 : 503).json({ success: report.ok, ...report, core: report.hard, services: report.soft, timestamp: new Date().toISOString() });
};
app.get('/health/ready', ready);
app.get('/health', ready);

// ── Route mounting ────────────────────────────────────────────────────────────

async function startServer(): Promise<http.Server | https.Server> {
  initializeSocket(httpServer);
  // Which AI provider runs each feature, and a warning for each that cannot (no key, or refused in production).
  logAiProviders();
  // Which social platforms have no OAuth app here (creators see "coming soon to Cue"; the env var names go to this log only).
  logSocialSetup();

  app.use('/api/auth', authRoutes);
  app.use('/api/oauth', oauthRoutes);
  app.use('/api/user', userRoutes);
  app.use('/api/contact', contactRoutes);
  app.use('/api/email', emailRoutes);
  // Preview of every email with sample data (docs/EMAILS.md); never in production.
  if (env.NODE_ENV !== 'production') app.use('/api/dev', emailPreviewRouter);
  // Fake platform chat for browser tests (POST /api/dev/stream-chat/:sessionId/inject); never in production.
  if (env.NODE_ENV !== 'production') app.use('/api/dev/stream-chat', streamChatDevRouter);
  app.use('/api/support', supportRoutes);
  // Public status page (frontend /status): plain component states and the team's notice.
  app.get('/api/status', getStatus);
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
  app.use('/api/quotes', quoteRoutes);
  app.use('/api/library', libraryRoutes);
  app.use('/api/usage', usageRoutes);
  app.use('/api/ai-providers', aiProviderRoutes);
  app.use('/api/ai-avatars', aiAvatarRoutes);
  app.use('/api/billing', billingRoutes);
  app.use('/api/payouts', payoutRoutes);
  app.use('/api/uploads/multipart', multipartRoutes);
  app.use('/api/phone-uploads', phoneUploadRoutes);
  app.use('/api/imports', urlImportRoutes);
  app.use('/api/setups', setupRoutes);
  app.use('/api/overlay', overlayRoutes);
  app.use('/api/brands', brandRoutes);
  app.use('/api/templates', templateRoutes);
  app.use('/api/edits', editRoutes);
  app.use('/api/caption-styles', captionStyleRoutes);
  app.use('/api/thumbnails', thumbnailRoutes);
  app.use('/api/edit-sounds', editSoundRoutes);
  app.use('/api/assets', assetRoutes);
  app.use('/api/edit-looks', editLookRoutes);
  app.use('/api/edit-templates', editTemplateRoutes);
  app.use('/api/tracks', trackRoutes);
  app.use('/api/exports', exportRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/onboarding', onboardingRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/comments', commentRoutes);
  app.use('/api/shares', shareRoutes);
  app.use('/api/review', reviewRoutes);
  app.use('/api/workspaces', workspaceRoutes);
  app.use('/api/webinars', webinarRoutes);
  app.use('/api/approvals', approvalRoutes);
  app.use('/api/podcasts', podcastRouter);
  // Public: podcast feeds and episode files (no sign-in; podcast apps keep these addresses).
  app.use('/api/pod', podcastFeedRouter);
  app.use('/api/meetings', meetingRoutes);
  app.use('/api/social', socialRoutes);
  app.use('/api/stream-chat', streamChatRoutes);
  app.use('/api/connectors', connectorRoutes);
  app.use('/api/engage', engageRoutes);
  app.use('/api/alert-sources', alertSourceRoutes);
  // Settings > Developer (signed in) and the public, versioned API (API keys only; API_DESIGN.md "Public API").
  app.use('/api/developer', developerRoutes);
  app.use('/api/v1', v1Routes);

  app.use('/admin/queues', protect, (req, res, next) => {
    // Production: only the configured admin; with none configured, nobody.
    if (env.NODE_ENV === 'production' && (!ADMIN_USER_ID || req.user?.userId !== ADMIN_USER_ID)) {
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
  .then(async (server) => {
    await recoverTranscripts().catch((e: Error) => logger.error('Transcript recovery failed', { error: e.message }));
    for (const w of secretWarnings(env)) logger[w.level](w.message);
    // Before reminders: an email with a new-secret watch link must find its registrant.
    await migrateWatchTokens();
    // Before anyone can start a meeting: duplicates from before the one-live index would block it.
    await settleDuplicateLiveMeetings();
    await recoverSocialPosts().catch((e: Error) => logger.error('Social post recovery failed', { error: e.message }));
    await recoverWebhookDeliveries().catch((e: Error) => logger.error('Webhook delivery recovery failed', { error: e.message }));
    await recoverMeetingReminders().catch((e: Error) => logger.error('Meeting reminder recovery failed', { error: e.message }));
    await recoverPublisher().catch((e: Error) => logger.error('Publisher recovery failed', { error: e.message }));
    startInviteReminders();
    // A take upload that went quiet reaches the host's inbox (services/uploadNotice.ts).
    startUploadWatch();
    // Deletes what the retention schedule promises (docs/legal/DATA_RETENTION.md): unused name-only guests.
    startRetentionSweeps();
    startEngager();
    // A stream that fails or drops between polls reaches every studio's live chip and Go live panel.
    startStreamUsage((ids) => { const io = getIOSafe(); if (io) ids.forEach((id) => void pushLiveState(io, id)); });
    startExportRecovery();
    // Stream alert sources stop within a minute of a stream that ended without End (services/alerts/sources/wiring.ts).
    startAlertSourceSweep();
    void startDailyBackup().catch((e: Error) => logger.error('Backup schedule failed', e));
    // Results of published posts, read on a schedule by their age (services/social/metrics).
    void startMetricsSweep().catch((e: Error) => logger.error('Post results schedule failed', e));
    server.listen(PORT, () => {
      const protocol = USE_HTTPS ? 'https' : 'http';
      logger.info(`Server started on ${protocol}://localhost:${PORT}`, {
        env: env.NODE_ENV,
        frontendUrl: env.FRONTEND_URL,
        email: env.EMAIL_MODE === 'outbox' ? `outbox (${env.EMAIL_OUTBOX_DIR}), nothing is sent` : 'send',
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
