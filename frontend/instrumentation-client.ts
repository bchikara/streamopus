import * as Sentry from '@sentry/nextjs';

/**
 * Browser error reporting to Sentry, only when NEXT_PUBLIC_SENTRY_DSN is set.
 * No session replay, no tracing, and nothing personal: people are reported
 * by id only and request data is dropped.
 */
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV,
    tracesSampleRate: 0,
    beforeSend(event) {
      if (event.request) { delete event.request.cookies; delete event.request.data; }
      if (event.user) event.user = { id: event.user.id };
      return event;
    },
  });
}
