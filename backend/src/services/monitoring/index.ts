import * as Sentry from '@sentry/node';
import { env } from '../../config/env';
import { setErrorReporter } from '../../utils/logger';
import { reportLogged, setSink, type Report } from './reporter';
import { scrubBreadcrumb, scrubEvent, scrubValue } from './scrub';
import { setHashKey } from './tags';

/**
 * Error reporting to Sentry, on only when SENTRY_DSN is set. Every
 * logger.error (controllers, queue jobs, sockets) is reported, plus anything
 * uncaught; queue jobs, socket events and timed loops add their tags and
 * steps (./jobs.ts, ./sockets.ts, ./context.ts). Nothing personal leaves:
 * every event goes through ./scrub.ts (emails, names, tokens, IPs, request
 * bodies, cookies, auth headers) and people are reported by id only.
 */

export const monitoringOn = Boolean(env.SENTRY_DSN);

setHashKey(env.JWT_SECRET);

function toSentry(r: Report): void {
  Sentry.withScope((scope) => {
    scope.setTags(r.tags);
    for (const c of r.crumbs) scope.addBreadcrumb({ category: r.tags.feature ?? 'app', message: c.message, data: c.data, timestamp: c.at / 1000 });
    if (r.extra) scope.setExtras(scrubValue(r.extra) as Record<string, unknown>);
    if (r.error) Sentry.captureException(r.error, { extra: { message: r.message } });
    else Sentry.captureMessage(r.message, 'error');
  });
}

if (monitoringOn) {
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    tracesSampleRate: 0.05,
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (b) => scrubBreadcrumb(b),
  });
  setSink(toSentry);
  setErrorReporter((message, error) => reportLogged(message, error));
}

export { Sentry };
export { step, tag } from './context';
export { reportError } from './reporter';
export { monitorQueue, runTick, noteWorker, noteWorkerIdle, noteWorkerLoad } from './jobs';
export { bump } from './signals';
