import { logger } from '../utils/logger';
import { clampDelay } from '../utils/streamDelay';
import { backupModeOf, type BackupMode } from '../utils/streamHealth/backup';
import { platformOf, targetHost } from './liveView';
import { abortRelay, openRelay } from './streamDelay';

/**
 * How each destination of an egress is delivered (tracker
 * stream-abr-delay-failover), decided once when it goes live:
 *
 * - delayed: egress pushes to a relay on Cue's media server, which sends it
 *   on the delay behind (services/streamDelay); the relay also handles the
 *   platform's backup server;
 * - not delayed, backup 'both': egress pushes to the main and the backup
 *   server (two outputs of the same encode);
 * - otherwise one push; with a backup and 'failover', stream health moves it
 *   to the backup server when the main one fails (services/streamHealth).
 *
 * Every push address stays on the server; `DeliveryMeta` names the platform
 * and server only, so it can go to stream health and the browser.
 */

export interface DeliveryInput { url: string; delaySec?: number; backupUrl?: string | null; backupMode?: BackupMode }

/** What stream health keeps per egress output, beside the address. */
export interface DeliveryMeta {
  platform: string;
  host: string;
  delaySec: number;
  relayId: string | null;
  /** The backup push address (main + backup pushed or failed over by stream health); never sent out. */
  backupUrl: string | null;
  backupMode: BackupMode;
  /** 'backup': the second output of a destination sent to both servers. */
  role: 'main' | 'backup';
  /** The output index of the other server of the same destination ('both'). */
  pair: number | null;
}

export interface Delivery {
  /** The addresses egress pushes to, in order. */
  urls: string[];
  metas: DeliveryMeta[];
  /** Per input, the egress addresses it uses (for the egress memory of references). */
  perInput: string[][];
  relays: string[];
}

function plain(i: DeliveryInput, delaySec: number, relayId: string | null): DeliveryMeta {
  const backupMode = backupModeOf(i.backupMode);
  return {
    platform: platformOf(i.url), host: targetHost(i.url), delaySec, relayId,
    backupUrl: backupMode === 'off' ? null : i.backupUrl ?? null, backupMode, role: 'main', pair: null,
  };
}

/** Plans the outputs for these destinations of one canvas; a plain reason when a delayed one cannot be relayed. */
export async function planDelivery(sessionId: string, inputs: ReadonlyArray<DeliveryInput>): Promise<Delivery | string> {
  const out: Delivery = { urls: [], metas: [], perInput: [], relays: [] };
  for (const i of inputs) {
    const delaySec = clampDelay(i.delaySec);
    const meta = plain(i, delaySec, null);
    if (delaySec > 0) {
      const relay = await openRelay(sessionId, { target: i.url, backupUrl: meta.backupUrl, backupMode: meta.backupMode, delaySec, platform: meta.platform });
      if (typeof relay === 'string') { await dropRelays(out.relays); return relay; }
      out.relays.push(relay.relayId);
      out.perInput.push([relay.ingestUrl]);
      out.urls.push(relay.ingestUrl);
      out.metas.push({ ...meta, relayId: relay.relayId });
      continue;
    }
    if (meta.backupUrl && meta.backupMode === 'both') {
      const at = out.urls.length;
      out.urls.push(i.url, meta.backupUrl);
      out.metas.push({ ...meta, pair: at + 1 }, { ...meta, role: 'backup', pair: at });
      out.perInput.push([i.url, meta.backupUrl]);
      continue;
    }
    out.urls.push(i.url);
    out.metas.push(meta);
    out.perInput.push([i.url]);
  }
  return out;
}

/** The egress never started (or the destination was taken off): its relays end at once. */
export async function dropRelays(ids: ReadonlyArray<string>): Promise<void> {
  for (const id of ids) await abortRelay(id).catch((e: Error) => logger.warn('Stream delay relay not ended', { error: e.message }));
}

/** The plain delivery of addresses with nothing known about them (an audience feed, a restart by Retry). */
export function plainMetas(urls: ReadonlyArray<string>): DeliveryMeta[] {
  return urls.map((url) => plain({ url }, 0, null));
}
