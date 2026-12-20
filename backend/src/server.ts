// Monitoring first, so it sees everything that loads after it.
import { monitoringOn, Sentry } from './services/monitoring';
import { env } from './config/env';
// Before any model is compiled: view-as requests may not write (startup/readOnlyGuard.ts).
import './startup/readOnlyGuard';
import './startup/readOnlyPatches';

import { livenessReport, readinessReport } from './services/healthChecks';
import type { ReadyReport } from './services/health/aggregate';
import { countResponses } from './middleware/responseCounter';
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
import phoneCameraRoutes from './routes/phoneCameraRoutes';
import urlImportRoutes from './routes/urlImportRoutes';
import uploadsFiles from './routes/uploadsFiles';
import liveTtsRoutes from './routes/liveTtsRoutes';
import { secretWarnings } from './config/secrets';
import { migrateWatchTokens } from './services/watchTokenMigration';
import { settleDuplicateLiveMeetings } from './services/meetingLiveDedupe';
import { requestOrigin } from './middleware/requestOrigin';
import { fakeDnsRouter, fakeOidcRouter } from './services/sso/fake/fakeIdp';
import { fakeSamlRouter } from './services/sso/fake/fakeSaml';
import scimRoutes from './routes/scimRoutes';
import express, { Application, Request, Response } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { guestAiGate } from './middleware/guestAiGate';
import { noOperators } from './middleware/noOperators';
import { viewAsGuard } from './middleware/viewAsGuard';
import packRoutes from './routes/packRoutes';
import { startPackOrigin } from './services/packs/origin';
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
import { closeSocket, initializeSocket } from './services/socketService';
import { rateLimitStoreReady } from './middleware/rateLimitStore';
import { serverAdapter as bullBoardAdapter } from './config/bullBoard';

import authRoutes from './routes/authRoutes';
import oauthRoutes from './routes/oauthRoutes';
import userRoutes from './routes/userRoutes';
import contactRoutes from './routes/contactRoutes';
import emailRoutes, { emailPreviewRouter } from './routes/emailRoutes';
import streamChatRoutes, { streamChatDevRouter } from './routes/streamChatRoutes';
import engagementRoutes from './routes/engagementRoutes';
import supportRoutes from './routes/supportRoutes';
import trustRoutes from './routes/trustRoutes';
import adminRoutes from './routes/adminRoutes';
import { getStatus } from './controllers/statusController';
import { getLanguages } from './controllers/languageController';
import sessionRoutes from './routes/sessionRoutes';
import seriesRoutes from './routes/seriesRoutes';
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
import docVersionRoutes from './routes/docVersionRoutes';
import templateRoutes from './routes/templateRoutes';
import voiceRoutes from './routes/voiceRoutes';
import voiceCloneRoutes, { voiceConsentRouter } from './routes/voiceCloneRoutes';
import aiActivityRoutes from './routes/aiActivityRoutes';
import askCueRoutes from './routes/askCueRoutes';
import transcriptRoutes from './routes/transcriptRoutes';
import editRoutes from './routes/editRoutes';
import captionStyleRoutes from './routes/captionStyleRoutes';
import thumbnailRoutes from './routes/thumbnailRoutes';
import editSoundRoutes from './routes/editSoundRoutes';
import assetRoutes from './routes/assetRoutes';
import editLookRoutes from './routes/editLookRoutes';
import editTemplateRoutes from './routes/editTemplateRoutes';
import workspaceTemplateRoutes from './routes/workspaceTemplateRoutes';
import trackRoutes from './routes/trackRoutes';
import exportRoutes from './routes/exportRoutes';
import onboardingRoutes from './routes/onboardingRoutes';
import analyticsRoutes from './routes/analyticsRoutes';
import notificationRoutes from './routes/notificationRoutes';
import { prefsRouter, whatsNewRouter } from './routes/prefsRoutes';
import commentRoutes from './routes/commentRoutes';
import shareRoutes from './routes/shareRoutes';
import reviewRoutes from './routes/reviewRoutes';
import workspaceRoutes from './routes/workspaceRoutes';
import webinarRoutes from './routes/webinarRoutes';
import approvalRoutes from './routes/approvalRoutes';
import accessRoutes from './routes/accessRoutes';
import { podcastFeedRouter, podcastRouter } from './routes/podcastRoutes';
import { embedRouter, referralRouter } from './routes/growthRoutes';
import quoteRoutes from './routes/quoteRoutes';
import meetingRoutes from './routes/meetingRoutes';
import socialRoutes from './routes/socialRoutes';
import connectorRoutes from './routes/connectorRoutes';
import crmRoutes from './routes/crmRoutes';
import { crmSetupLines } from './services/crm/config';
import engageRoutes from './routes/engageRoutes';
import seoRoutes from './routes/seoRoutes';
import alertSourceRoutes from './routes/alertSourceRoutes';
import developerRoutes from './routes/developerRoutes';
import v1Routes from './routes/v1Routes';
import trashRoutes from './routes/trashRoutes';
import contentExportRoutes from './routes/contentExportRoutes';
import lmsRoutes from './routes/lmsRoutes';
import trashDevRouter from './routes/trashDevRoutes';
import editAssistDevRouter from './routes/editAssistDevRoutes';
import billingStubRouter from './routes/billingStubRoutes';
import paymentsStubRouter from './routes/paymentsStubRoutes';
import moneyRoutes from './routes/moneyRoutes';
import guestBookingRoutes from './routes/guestBookingRoutes';
import { brandingRouter, customDomainRouter } from './routes/brandingRoutes';
import { customHostGate } from './middleware/customHost';
import { startAlertSourceSweep } from './services/alerts/sources/wiring';

// Every queue, registered for /health/ready; processors run unless PROCESS_ROLE=api (config/processRole.ts).
import './queues';
import { runsJobs } from './config/processRole';
import { startBackgroundWork } from './startup/background';
import { installShutdown, isDraining } from './startup/shutdown';
import { releaseRelays, startRelayAdoption } from './services/streamDelay';

const USE_HTTPS = env.USE_HTTPS;
const PORT = env.PORT;
const ADMIN_USER_ID = env.ADMIN_USER_ID;

// The worker role has its own entry (dist/worker.js); this file is the API.
if (env.PROCESS_ROLE === 'worker') {
  logger.error('PROCESS_ROLE=worker runs dist/worker.js, not the API server');
  process.exit(1);
}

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
// A workspace's custom domain (adv-cdn-custom): unknown hosts refused, public calls only, no cookies either way.
app.use((req, res, next) => { void customHostGate(req, res, next); });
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
// SCIM provisioning (adv-sso): its own parser (application/scim+json) and bearer-token sign-in, before the app's.
app.use('/scim/v2', scimRoutes);
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());
// No Mongo operators from the outside ({"$ne": null} in place of a token).
app.use(noOperators);
// Show guests never start AI work on the show they were added to: one gate before every AI route (middleware/guestAiGate.ts).
app.use(guestAiGate);
// Country and device of each request, for the audit log's "from where" (middleware/requestOrigin.ts).
app.use(requestOrigin);
// After cookies are read: a cookie-signed change from another site is refused.
app.use(rejectCrossSite);
// A staff "view as" sign-in may only read (middleware/viewAsGuard.ts), on every route below.
app.use(viewAsGuard);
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
  // A stopping instance leaves the load balancer first (startup/shutdown.ts).
  if (isDraining()) { res.status(503).json({ success: false, status: 'draining', timestamp: new Date().toISOString() }); return; }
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
  crmSetupLines().forEach((line) => logger.info(line));

  app.use('/api/auth', authRoutes);
  app.use('/api/oauth', oauthRoutes);
  app.use('/api/user', userRoutes);
  app.use('/api/contact', contactRoutes);
  app.use('/api/email', emailRoutes);
  // Preview of every email with sample data (docs/EMAILS.md); never in production.
  // TEST ONLY: fake OpenID provider and fake DNS for single sign-on (SSO_FAKE_IDP / SSO_FAKE_DNS; null in production).
  const fakeOidc = fakeOidcRouter();
  if (fakeOidc) app.use('/api/dev/fake-oidc', fakeOidc);
const fakeSaml = fakeSamlRouter();
if (fakeSaml) app.use('/api/dev/fake-saml', fakeSaml);
  const fakeDns = fakeDnsRouter();
  if (fakeDns) app.use('/api/dev/fake-dns', fakeDns);
  if (env.NODE_ENV !== 'production') app.use('/api/dev', emailPreviewRouter);
  // Fake platform chat for browser tests (POST /api/dev/stream-chat/:sessionId/inject); never in production.
  if (env.NODE_ENV !== 'production') app.use('/api/dev/stream-chat', streamChatDevRouter);
  app.use('/api/support', supportRoutes);
  app.use('/api/trust', trustRoutes);
  app.use('/api/admin', adminRoutes);
  // Public status page (frontend /status): plain component states and the team's notice.
  app.get('/api/status', getStatus);
  app.use('/api/sessions', sessionRoutes);
  app.use('/api/series', seriesRoutes);
  app.use('/api/stream', streamRoutes);
  app.use('/api/upload', uploadRoutes);
  app.use('/api/backgrounds', backgroundRoutes);
  app.use('/api/transcription', transcriptionRoutes);
  app.use('/api/livekit', livekitRoutes);
  app.use('/api/projects', projectRoutes);
  app.use('/api/recordings', recordingRoutes);
  // Voice clones need recorded consent from the voice's owner; the consent link is public (services/voiceClone/).
  app.use('/api/voices/clones', voiceCloneRoutes);
  app.use('/api/voice-consent', voiceConsentRouter);
  app.use('/api/voices', voiceRoutes);
  // A producer's typed line read on stream by a stock voice (services/liveTts.ts).
  app.use('/api/live-tts', liveTtsRoutes);
  // Settings > AI activity: every AI action in the workspace, with undo (services/aiActivity/).
  app.use('/api/ai-activity', aiActivityRoutes);
  // Ask Cue, the in-app agent: runs, progress and the person's approvals (services/agent/).
  app.use('/api/agent', askCueRoutes);
  // What transcription, translation and AI voices can do here, per language (utils/languages/).
  app.get('/api/languages', protect, getLanguages);
  app.use('/api/transcripts', transcriptRoutes);
  app.use('/api/clips', clipRoutes);
  // The Library's Trash: restore or delete forever (services/trash/).
  app.use('/api/trash', trashRoutes);
  // Download all my content: a background zip of every file, emailed when ready (services/contentExport/).
  app.use('/api/content-exports', contentExportRoutes);
  // Export for LMS: SCORM packages of an export or a webinar replay; the stream link is public (services/lms/).
  app.use('/api/lms', lmsRoutes);
  // Time hooks for browser tests: run the trash purge and export expiry as if days had passed; never in production.
  if (env.NODE_ENV !== 'production') app.use('/api/dev/time', trashDevRouter);
  // A fixed model answer for one person's "Ask the editor" requests in browser tests; never in production.
  if (env.NODE_ENV !== 'production') app.use('/api/dev/assist', editAssistDevRouter);
  app.use('/api/quotes', quoteRoutes);
  app.use('/api/library', libraryRoutes);
  app.use('/api/usage', usageRoutes);
  app.use('/api/ai-providers', aiProviderRoutes);
  app.use('/api/ai-avatars', aiAvatarRoutes);
  // The fake Stripe's checkout page and renewal hook (BILLING_STUB, which env.ts never turns on in production).
  if (env.BILLING_STUB && env.NODE_ENV !== 'production') app.use('/api/billing/stub', billingStubRouter);
  app.use('/api/billing', billingRoutes);
  app.use('/api/payouts', payoutRoutes);
  // Tips and memberships (routes/moneyRoutes.ts); the fake Connect's pages only with PAYMENTS_STUB (never in production).
  app.use('/api/money', moneyRoutes);
  // Guest booking pages, releases and the guest list (routes/guestBookingRoutes.ts).
  app.use('/api/guest-booking', guestBookingRoutes);
  if (env.PAYMENTS_STUB && env.NODE_ENV !== 'production') app.use('/api/payments/stub', paymentsStubRouter);
  app.use('/api/uploads/multipart', multipartRoutes);
  app.use('/api/phone-uploads', phoneUploadRoutes);
  app.use('/api/phone-cameras', phoneCameraRoutes);
  app.use('/api/imports', urlImportRoutes);
  app.use('/api/setups', setupRoutes);
  app.use('/api/overlay', overlayRoutes);
  app.use('/api/brands', brandRoutes);
  app.use('/api/versions', docVersionRoutes);
  app.use('/api/packs', packRoutes);
  app.use('/api/templates', templateRoutes);
  app.use('/api/edits', editRoutes);
  app.use('/api/caption-styles', captionStyleRoutes);
  app.use('/api/thumbnails', thumbnailRoutes);
  app.use('/api/edit-sounds', editSoundRoutes);
  app.use('/api/assets', assetRoutes);
  app.use('/api/edit-looks', editLookRoutes);
  app.use('/api/edit-templates', editTemplateRoutes);
  app.use('/api/workspace-templates', workspaceTemplateRoutes);
  app.use('/api/tracks', trackRoutes);
  app.use('/api/exports', exportRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/prefs', prefsRouter);
  app.use('/api/whats-new', whatsNewRouter);
  app.use('/api/onboarding', onboardingRoutes);
  app.use('/api/analytics', analyticsRoutes);
  app.use('/api/comments', commentRoutes);
  app.use('/api/shares', shareRoutes);
  app.use('/api/review', reviewRoutes);
  app.use('/api/workspaces', workspaceRoutes);
  // White label and custom domains (routes/brandingRoutes.ts); the TLS ask and host lookup are public.
  app.use('/api/workspaces', brandingRouter);
  app.use('/api/custom-domains', customDomainRouter);
  app.use('/api/webinars', webinarRoutes);
  app.use('/api/approvals', approvalRoutes);
  app.use('/api/access', accessRoutes);
  app.use('/api/podcasts', podcastRouter);
  // Referrals, the Made with Cue badge and the embeddable player (routes/growthRoutes.ts).
  app.use('/api/referrals', referralRouter);
  app.use('/api/embed', embedRouter);
  // Public: podcast feeds and episode files (no sign-in; podcast apps keep these addresses).
  app.use('/api/pod', podcastFeedRouter);
  app.use('/api/meetings', meetingRoutes);
  app.use('/api/social', socialRoutes);
  app.use('/api/stream-chat', streamChatRoutes);
  app.use('/api/engagement', engagementRoutes);
  app.use('/api/connectors', connectorRoutes);
  app.use('/api/crm', crmRoutes);
  app.use('/api/engage', engageRoutes);
  // Post copy checks and "Fix it" in the composer (utils/seoRules.ts, services/seo/).
  app.use('/api/seo', seoRoutes);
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
    for (const w of secretWarnings(env)) logger[w.level](w.message);
    // Before reminders: an email with a new-secret watch link must find its registrant.
    await migrateWatchTokens();
    // Before anyone can start a meeting: duplicates from before the one-live index would block it.
    await settleDuplicateLiveMeetings();
    // Recoveries and timed loops live with the job processors (PROCESS_ROLE all or worker, startup/background.ts).
    if (runsJobs() && env.TIMED_LOOPS) await startBackgroundWork();
    // Stream alert sources stop within a minute of a stream that ended without End (services/alerts/sources/wiring.ts).
    // Per instance: it sweeps the sessions this instance's sockets started.
    startAlertSourceSweep();
    // Delay relays of this instance end and let go of their leases, so another instance takes them over at once.
    installShutdown([{ name: 'sockets and HTTP', run: closeSocket }, { name: 'stream delay relays', run: releaseRelays }]);
    // Dev and single-host runs: imported show pack files on their own origin (PACK_CONTENT_PORT; production runs dist/packOrigin.js).
    startPackOrigin();
    // Delayed destinations whose instance stopped are run again here (services/streamDelay).
    startRelayAdoption();
    // Limits count in Redis from the first request; until it answers they count in this process (middleware/rateLimitStore.ts).
    if (!(await rateLimitStoreReady())) logger.warn('Rate limits count in this process until Redis answers');
    server.listen(PORT, () => {
      const protocol = USE_HTTPS ? 'https' : 'http';
      logger.info(`Server started on ${protocol}://localhost:${PORT}`, {
        env: env.NODE_ENV,
        role: env.PROCESS_ROLE,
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
