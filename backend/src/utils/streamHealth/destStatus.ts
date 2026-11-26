import type { DestReading, EgressReading, FailReason, ResultReading } from './types';

/**
 * Turns what LiveKit Egress reports (EgressInfo and its StreamInfo list) into
 * one state per destination, and an egress error into plain words. Egress
 * itself reconnects a dropped RTMP push and counts it in `retries` and
 * `lastRetryAt`, so a recent retry reads as "reconnecting", not "live".
 */

const EGRESS_STARTING = 0;
const EGRESS_ENDING = 2;
const EGRESS_COMPLETE = 3;
const EGRESS_LIMIT = 6;
const RESULT_FINISHED = 1;
const RESULT_FAILED = 2;
/** A push that retried this recently is still settling. */
export const RECONNECT_WINDOW_MS = 15_000;

const REASONS: ReadonlyArray<[RegExp, FailReason]> = [
  [/stream ?key|badname|bad name|unauthori[sz]ed|forbidden|\b40[13]\b|publish\.denied|auth(entication)? failed|invalid key|not authori[sz]ed/i, 'key'],
  [/connect\.rejected|rejected|refused by (the )?server|server refused|already (publishing|in use|live)|not accepting|stream (is )?not (started|live)|ingest (is )?(closed|disabled)/i, 'refused'],
  [/limit reached|time ?limit|max(imum)? duration/i, 'limit'],
  [/worker|egress (server )?(unavailable|not found)|no response/i, 'worker'],
  [/timeout|timed out|could not (connect|resolve)|connection (refused|reset|closed|lost)|resolve|unreachable|network|broken pipe|\beof\b|dns|socket|i\/o/i, 'network'],
];

/** The kind of failure an egress or stream error describes. */
export function classifyError(error: string): FailReason {
  const e = error.trim();
  if (!e) return 'unknown';
  return REASONS.find(([re]) => re.test(e))?.[1] ?? 'unknown';
}

/** What the panel says about a failure. */
export function reasonText(reason: FailReason): string {
  switch (reason) {
    case 'key': return 'The platform did not accept the stream key. Check the key in the destination settings.';
    case 'refused': return 'The platform refused the stream. Check that live streaming is turned on there.';
    case 'network': return 'Could not reach the platform. A network problem between our server and theirs.';
    case 'worker': return 'Our stream server stopped answering.';
    case 'limit': return 'The stream reached its time limit.';
    default: return 'The stream to this destination stopped.';
  }
}

function failed(error: string): DestReading {
  const reason = classifyError(error);
  return { state: 'failed', reason, text: reasonText(reason) };
}

/** The state of one destination of one egress, read at `now` (ms). */
export function readResult(egress: Pick<EgressReading, 'status' | 'error'>, r: ResultReading, now: number, reachable = true): DestReading {
  if (r.status === RESULT_FINISHED) return { state: 'ended' };
  if (r.status === RESULT_FAILED) return failed(r.error || egress.error);
  if (egress.status === EGRESS_LIMIT) return { state: 'failed', reason: 'limit', text: reasonText('limit') };
  if (egress.status === EGRESS_ENDING || egress.status === EGRESS_COMPLETE) return { state: 'ended' };
  if (egress.status > EGRESS_COMPLETE) return failed(egress.error);
  if (!reachable) return { state: 'failed', reason: 'worker', text: reasonText('worker') };
  if (egress.status === EGRESS_STARTING || !r.startedAt) return { state: 'connecting' };
  if (r.retries > 0 && r.lastRetryAt && now - r.lastRetryAt < RECONNECT_WINDOW_MS) {
    return { state: 'reconnecting', text: 'The platform dropped the connection. Reconnecting.' };
  }
  return { state: 'live' };
}

/** Everything before the last path part: the address without its stream key. */
function withoutKey(url: string): string {
  const i = url.lastIndexOf('/');
  return i > url.indexOf('://') + 2 ? url.slice(0, i) : url;
}

/**
 * Which reported stream belongs to each address we started with. LiveKit may
 * hide the stream key in what it reports, so an exact match comes first (the
 * newest, after a retry), then the same address without its key, taken in
 * order. -1: not reported.
 */
export function matchResults(original: ReadonlyArray<string>, reported: ReadonlyArray<string>): number[] {
  const used = new Set<number>();
  const take = (pred: (u: string) => boolean, latest: boolean): number => {
    const ok = (u: string, n: number) => !used.has(n) && pred(u);
    const hits = reported.map((u, n) => (ok(u, n) ? n : -1)).filter((n) => n >= 0);
    const i = hits.length ? (latest ? hits[hits.length - 1] : hits[0]) : -1;
    if (i >= 0) used.add(i);
    return i;
  };
  // An address added again after a failure is reported twice: the newer report is the one that counts.
  const exact = original.map((o) => take((u) => u === o, true));
  return exact.map((i, n) => (i >= 0 ? i : take((u) => withoutKey(u) === withoutKey(original[n]), false)));
}
