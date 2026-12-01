import crypto from 'crypto';
import { uuidFromHash } from './catalogue';

/** One event as Cue sends it to the analytics provider. Pure: no settings, no network. */
export interface OutEvent {
  event: string;
  distinctId: string;
  props: Record<string, number | boolean | string>;
  at: Date;
  /** Same key, same uuid: a happening sent twice is stored once. */
  dedupeKey?: string;
}

/** The PostHog capture request body. */
export function captureBody(e: OutEvent, apiKey: string): Record<string, unknown> {
  return {
    api_key: apiKey,
    event: e.event,
    distinct_id: e.distinctId,
    timestamp: e.at.toISOString(),
    ...(e.dedupeKey ? { uuid: uuidFromHash(crypto.createHash('sha256').update(`${e.event}:${e.dedupeKey}`).digest('hex')) } : {}),
    properties: {
      ...e.props,
      $lib: 'cue-server',
      // The request comes from Cue's server, never the person's browser: no address or place is derived.
      $geoip_disable: true,
      $ip: null,
      // Events only, no person profile with properties.
      $process_person_profile: false,
    },
  };
}
