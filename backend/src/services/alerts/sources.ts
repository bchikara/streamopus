import crypto from 'crypto';
import { normalizeAlert, type AlertSource } from '../../utils/alertEvent';
import { alertQueue } from './alertPipeline';

/**
 * Where platform events will come from (tracker: a separate later item).
 * Each platform (Twitch EventSub, YouTube live chat and memberships,
 * Streamlabs socket) becomes one adapter that turns its own payloads into
 * raw alerts and hands them to `emit`; this module normalizes and queues
 * them, so the queue, templates, read-aloud and renderers never change per
 * platform. No adapter is registered yet and nothing here calls out.
 */

export type PlatformSource = Exclude<AlertSource, 'test'>;

/** A platform event before cleaning: the adapter maps its payload to these fields. */
export interface RawAlert { kind: string; name: string; amount?: number; currency?: string; message?: string }

export interface AlertSourceContext {
  sessionId: string;
  /** The account's sealed platform token, when the adapter needs one (services/social/tokens.ts style). */
  accountId?: string;
  emit: (raw: RawAlert) => void;
  signal: AbortSignal;
}

export interface AlertSourceAdapter {
  readonly platform: PlatformSource;
  /** Start listening for one session; resolve once subscribed. Must stop when `signal` aborts. */
  connect(ctx: AlertSourceContext): Promise<void>;
}

const adapters = new Map<PlatformSource, AlertSourceAdapter>();

export function registerAlertSource(adapter: AlertSourceAdapter): void {
  adapters.set(adapter.platform, adapter);
}

export const alertSource = (platform: PlatformSource): AlertSourceAdapter | null => adapters.get(platform) ?? null;

/** One platform event into the session's alert line. Returns false when it was not a valid alert or the line is full. */
export function ingestPlatformAlert(sessionId: string, platform: PlatformSource, raw: RawAlert): boolean {
  const parsed = normalizeAlert(raw, platform, crypto.randomBytes(8).toString('hex'), Date.now());
  if (!parsed.ok) return false;
  return alertQueue().enqueue(sessionId, parsed.event).ok;
}
