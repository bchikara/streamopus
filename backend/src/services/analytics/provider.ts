import { env } from '../../config/env';
import { captureBody, type OutEvent } from '../../utils/analytics/capture';
import { logger } from '../../utils/logger';

/**
 * Where product-analytics events go: PostHog's capture API over plain fetch
 * (no SDK, no browser script, no cookies). EU cloud by default
 * (ANALYTICS_HOST); a self-hosted PostHog works with the same call. Off
 * (every send is a no-op) until ANALYTICS_KEY is set; ANALYTICS_DEBUG logs
 * each accepted event for local checks.
 */

const SEND_TIMEOUT_MS = 3000;

export const analyticsOn = (): boolean => Boolean(env.ANALYTICS_KEY) || env.ANALYTICS_DEBUG;

export async function sendEvent(e: OutEvent): Promise<void> {
  if (env.ANALYTICS_DEBUG) logger.info('Analytics event', { event: e.event, props: e.props, dedupe: Boolean(e.dedupeKey) });
  if (!env.ANALYTICS_KEY) return;
  try {
    const r = await fetch(`${env.ANALYTICS_HOST}/capture/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(captureBody(e, env.ANALYTICS_KEY)),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (!r.ok) logger.warn('Analytics event not accepted', { event: e.event, status: r.status });
  } catch (error) {
    logger.warn('Analytics event not sent', { event: e.event, error: (error as Error).message });
  }
}
