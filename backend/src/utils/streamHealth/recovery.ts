import { delayLabel } from '../streamDelay';
import { NOTICE_MS, nextAddress, reconnectedText, type BackupMode } from './backup';
import type { DestReading, DestState } from './types';

/**
 * Pure rules stream health applies on top of what LiveKit reports (tracker
 * stream-abr-delay-failover): what a delayed destination's relay says, the
 * reconnect line ("Reconnected to YouTube after 4 s"), and which server the
 * next automatic try goes to.
 */

/** What a delay relay reports (services/streamDelay/relay.ts RelayStatus). */
export interface RelayReading {
  state: 'waiting' | 'buffering' | 'live' | 'reconnecting' | 'failed' | 'done';
  onBackup: boolean;
  retryAt?: number;
  text?: string;
}

/**
 * A delayed destination: egress pushes to the relay, the relay to the
 * platform. The egress leg failing is the destination failing; otherwise the
 * relay's state is the platform's. `relay` null: no instance runs it (one died
 * and the lease has not run out): reconnecting, adopted within 30 s.
 * `egressDone`: the stream was stopped and the relay is playing out.
 */
export function relayView(egress: DestReading, relay: RelayReading | null, delaySec: number, now: number, egressDone = false): DestReading {
  if (egress.state === 'failed' || (egress.state !== 'live' && !egressDone)) return egress;
  if (!relay) return { state: 'reconnecting', text: 'Starting the delay again on another server.' };
  const label = delayLabel(delaySec);
  switch (relay.state) {
    case 'waiting':
    case 'buffering':
      return { state: 'connecting', text: `Holding the stream back: it starts on the platform in ${delaySec} s.` };
    case 'live':
      return egressDone ? { state: 'live', text: `Stopped. ${label.replace('Delayed by', 'Playing out the last')}.` } : { state: 'live' };
    case 'reconnecting': {
      const wait = relay.retryAt ? Math.max(1, Math.ceil((relay.retryAt - now) / 1000)) : 0;
      return { state: 'reconnecting', text: wait ? `The platform dropped the connection. Trying again in ${wait} s.` : 'The platform dropped the connection. Reconnecting.' };
    }
    case 'failed':
      return { state: 'failed', reason: 'network', text: relay.text ?? 'Could not reach the platform.' };
    default:
      return { state: 'ended' };
  }
}

export interface Recovery { downSince: number | null; lastLiveAt: number | null; notice?: { text: string; until: number } }

/**
 * Follow one destination from one reading to the next. Leaving live starts
 * the outage at the last moment it was seen live; coming back sets the
 * reconnect line. `upAt` is when it came back, when known better than now
 * (LiveKit's own reconnect time, `lastRetryAt`).
 */
export function stepRecovery(r: Recovery, prev: DestState, next: DestState, platform: string, now: number, upAt?: number): Recovery {
  const down = (s: DestState) => s === 'reconnecting' || s === 'failed';
  if (next === 'live') {
    const back = r.downSince !== null && (down(prev) || prev === 'connecting');
    const at = upAt && r.downSince !== null && upAt > r.downSince && upAt <= now ? upAt : now;
    return {
      downSince: null, lastLiveAt: now,
      ...(back ? { notice: { text: reconnectedText(platform, at - (r.downSince as number)), until: now + NOTICE_MS } } : r.notice ? { notice: r.notice } : {}),
    };
  }
  if (down(next) && prev === 'live') return { ...r, downSince: r.lastLiveAt ?? now, notice: undefined };
  return r;
}

/**
 * The address of the next automatic try of a failed (not delayed) destination:
 * with a backup and 'failover' it alternates between the main and the backup
 * server; otherwise the same address again.
 */
export function retryAddress(current: string, mainUrl: string | null, backupUrl: string | null, mode: BackupMode): { url: string; onBackup: boolean } {
  if (!mainUrl || !backupUrl || mode !== 'failover') return { url: current, onBackup: false };
  const next = nextAddress(current === backupUrl ? 'backup' : 'main', mode, true);
  return next === 'backup' ? { url: backupUrl, onBackup: true } : { url: mainUrl, onBackup: false };
}
