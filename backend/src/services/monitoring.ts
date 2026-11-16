import * as Sentry from '@sentry/node';
import { env } from '../config/env';
import { setErrorReporter } from '../utils/logger';

/**
 * Error reporting to Sentry, on only when SENTRY_DSN is set. Every
 * logger.error (controllers, queue jobs, sockets) is reported with its
 * message, plus anything uncaught. Nothing personal leaves: request bodies,
 * cookies and the Authorization header are dropped, and people are reported
 * by id only.
 */

export const monitoringOn = Boolean(env.SENTRY_DSN);

if (monitoringOn) {
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    tracesSampleRate: 0.05,
    beforeSend(event) {
      if (event.request) {
        delete event.request.cookies;
        delete event.request.data;
        if (event.request.headers) {
          delete event.request.headers.authorization;
          delete event.request.headers.cookie;
        }
      }
      if (event.user) event.user = { id: event.user.id };
      return event;
    },
  });
  setErrorReporter((message, error) => {
    if (error instanceof Error) Sentry.captureException(error, { extra: { message } });
    else Sentry.captureMessage(message, { level: 'error', extra: error as Record<string, unknown> | undefined });
  });
}

export { Sentry };
