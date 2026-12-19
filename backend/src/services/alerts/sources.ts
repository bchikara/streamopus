import crypto from 'crypto';
import { normalizeAlert, type AlertSource } from '../../utils/alertEvent';
import { alertQueue } from './alertPipeline';
import { logPlatformAlert } from './alertLog';
import { AlertDeduper } from './sources/dedupe';
import type { SourceStatus } from './sources/common';

/**
 * Where platform events come from (tracker show-event-sources). Each platform
 * (Twitch EventSub, YouTube live chat, Streamlabs socket, StreamElements
 * Astro; services/alerts/sources/) is one adapter that turns its own payloads
 * into raw alerts and hands them to `emit`; this module drops repeats across
 * sources, normalizes and queues them, so the queue, templates, read-aloud
 * and renderers never change per platform. The runner (sources/runner.ts)
 * starts adapters when a stream goes live and stops them when it ends.
 */

export type PlatformSource = Exclude<AlertSource, 'test'>;

/** A platform event before cleaning: the adapter maps its payload to these fields. */
export interface RawAlert {
  kind: string;
  name: string;
  amount?: number;
  currency?: string;
  message?: string;
  /** The platform's own id for the event, for dropping repeats. */
  eventId?: string;
}

export interface AlertSourceContext {
  sessionId: string;
  /** The host's AlertSourceConnection id; the adapter reads its sealed token through its own deps. */
  accountId?: string;
  emit: (raw: RawAlert) => void;
  /** Connection state for Settings and the studio's Alerts card. */
  status: (s: SourceStatus) => void;
  signal: AbortSignal;
}

export interface AlertSourceAdapter {
  readonly platform: PlatformSource;
  /** Listen for one session until `signal` aborts (reconnecting by itself); resolves when it stops for good. */
  connect(ctx: AlertSourceContext): Promise<void>;
}

const adapters = new Map<PlatformSource, AlertSourceAdapter>();

export function registerAlertSource(adapter: AlertSourceAdapter): void {
  adapters.set(adapter.platform, adapter);
}

export const alertSource = (platform: PlatformSource): AlertSourceAdapter | null => adapters.get(platform) ?? null;

const deduper = new AlertDeduper();

export type IngestResult = 'queued' | 'duplicate' | 'invalid' | 'full';

/** One platform event into the session's alert line, unless another source already sent it. */
export function ingestPlatformAlert(sessionId: string, platform: PlatformSource, raw: RawAlert, now = Date.now()): IngestResult {
  const parsed = normalizeAlert(raw, platform, crypto.randomBytes(8).toString('hex'), now);
  if (!parsed.ok) return 'invalid';
  const e = parsed.event;
  if (deduper.isDuplicate(sessionId, { platform, kind: e.kind, name: e.name, amount: e.amount, eventId: raw.eventId }, now)) return 'duplicate';
  // It happened on the platform whether or not the queue had room: the engagement report counts it.
  logPlatformAlert(sessionId, e);
  return alertQueue().enqueue(sessionId, e).ok ? 'queued' : 'full';
}

/** The stream ended: repeats no longer matter. */
export const forgetSeenAlerts = (sessionId: string): void => deduper.forget(sessionId);
