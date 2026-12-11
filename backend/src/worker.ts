// Monitoring first, so it sees everything that loads after it.
import './services/monitoring';
import { env } from './config/env';
import http from 'http';
import { connectDatabase } from './config/database';
import { logger } from './utils/logger';
import { initializeEmitter } from './services/socketService';
import { answerForwardsAsBystander } from './socket/handlers/streamChatHandlers';
import { livenessReport, readinessReport } from './services/healthChecks';
import { logAiProviders } from './services/aiProviders';
import './queues';
import { startBackgroundWork } from './startup/background';
import { installShutdown, isDraining } from './startup/shutdown';

/**
 * The worker process (PROCESS_ROLE=worker, `node dist/worker.js`): runs every
 * queue's jobs and, with TIMED_LOOPS on, the recoveries and timed loops. No
 * public HTTP; a health port (WORKER_HEALTH_PORT, default 8001) answers
 * /health/live and /health/ready like the API's, for the container probe and
 * the alerts in docs/OPS_MONITORING.md. Job progress reaches browsers through
 * the Socket.io Redis adapter (services/socketService.ts initializeEmitter).
 */

if (env.PROCESS_ROLE === 'api') {
  logger.error('PROCESS_ROLE=api runs dist/server.js; the worker needs PROCESS_ROLE=worker');
  process.exit(1);
}

function send(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function healthServer(): http.Server {
  return http.createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0];
    if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });
    if (path === '/health/live') return send(res, 200, { ...livenessReport(), role: 'worker' });
    if (path === '/health/ready' || path === '/health') {
      if (isDraining()) return send(res, 503, { success: false, status: 'draining' });
      readinessReport()
        .then((r) => send(res, r.ok ? 200 : 503, { success: r.ok, role: 'worker', ...r, timestamp: new Date().toISOString() }))
        .catch((e: Error) => send(res, 503, { success: false, error: e.message }));
      return;
    }
    send(res, 404, { error: 'not found' });
  });
}

async function main(): Promise<void> {
  await connectDatabase();
  answerForwardsAsBystander(initializeEmitter());
  logAiProviders();
  if (env.TIMED_LOOPS) await startBackgroundWork();
  const health = healthServer();
  installShutdown([{ name: 'health port', run: () => new Promise<void>((r) => { health.close(() => r()); }) }]);
  health.listen(env.WORKER_HEALTH_PORT, () => {
    logger.info(`Worker started; health on :${env.WORKER_HEALTH_PORT}`, { env: env.NODE_ENV, timedLoops: env.TIMED_LOOPS });
  });
}

main().catch((error: Error) => {
  logger.error('Worker failed to start', error);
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
