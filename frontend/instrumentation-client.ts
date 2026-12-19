import * as Sentry from '@sentry/nextjs';
import { scrubBreadcrumb, scrubEvent } from '@/lib/monitoring/scrub';
import { installRecentErrors } from '@/lib/support/recentErrors';

/**
 * Browser error reporting to Sentry, only when NEXT_PUBLIC_SENTRY_DSN is set.
 * No session replay, no tracing, and nothing personal: every event and
 * breadcrumb goes through lib/monitoring/scrub.ts (emails, names, tokens,
 * IPs, query strings of join links), and people are reported by id only.
 * Studio panels report through components/studio/PanelBoundary.tsx.
 */
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;

// The last few errors in memory, for support chat's diagnostics (shown before sending; always on, never sent by itself).
installRecentErrors();

if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV,
    tracesSampleRate: 0,
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (b) => scrubBreadcrumb(b),
  });
}
