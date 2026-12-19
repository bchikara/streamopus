import { env } from '../../config/env';
import { runTick } from '../monitoring/jobs';
import { fetchHttp } from './accounts';
import { isSetUp, socialConfig } from './config';
import { audiencePass } from './audience/audience';
import { competitorPass } from './competitors/daily';
import { competitorDeps } from './competitors/access';

/**
 * The daily audience and competitor reads (WORKER_SPECS 'social-analytics',
 * an hourly tick that does what is due): YouTube audience once a UTC day per
 * account that allowed results (services/social/audience/), and each
 * workspace's followed channels once a day (services/social/competitors/).
 * Off with SOCIAL_METRICS_ENABLED=0 like the results sweep; nothing is read
 * while the YouTube app is not set up and no public API key is given.
 */

const EVERY_MS = 3_600_000;

export async function analyticsPass(now = Date.now()): Promise<{ audience: number; competitors: number }> {
  const youtube = isSetUp(socialConfig(), 'youtube');
  if (!youtube && !env.YOUTUBE_PUBLIC_API_KEY) return { audience: 0, competitors: 0 };
  const audience = youtube ? await audiencePass(fetchHttp, now) : 0;
  const competitors = await competitorPass({ ...competitorDeps(), now });
  return { audience, competitors };
}

export function startAnalyticsLoop(): void {
  if (!env.SOCIAL_METRICS_ENABLED) return;
  const tick = () => void runTick('social-analytics', () => analyticsPass());
  setInterval(tick, EVERY_MS).unref();
  setTimeout(tick, 90_000).unref();
}
