import { logger } from '../../utils/logger';
import { egressClient } from '../livekitServer';
import { getIOSafe } from '../socketService';
import { workerAnswers } from '../liveStreams';
import { isTestStreamUrl } from '../../controllers/testStreamController';
import { formatOfLayout, platformOf, targetHost } from '../liveView';
import { matchResults, readResult } from '../../utils/streamHealth/destStatus';
import { onFailed, onLive, onManualRetry, onTried, retryDue } from '../../utils/streamHealth/retry';
import { buildReport } from '../../utils/streamHealth/report';
import type { EgressReading, HealthSample, StreamFormat } from '../../utils/streamHealth/types';
import { StreamReport } from '../../models/StreamReport';
import { noteWorker, noteWorkerIdle } from '../monitoring/jobs';
import { bump } from '../monitoring/signals';
import { runInContext } from '../monitoring/context';
import { hashed } from '../monitoring/tags';
import {
  addReading, allRooms, dropRoom, getRoom, newDest, roomAlerts, roomFor, setDestState, snapshotOf, trackEpisodes,
  type DestRuntime, type EgressRuntime, type RoomRuntime, type StreamHealthSnapshot,
} from './store';

/**
 * Watches a session's live stream from start to end (tracker stream-health):
 * every few seconds it reads each egress from LiveKit, moves each destination
 * through connecting / live / reconnecting / failed, tries a failed one again
 * with backoff (remove and re-add its address on the running egress), pushes
 * `stream-health` to the host and producers, and saves the report when the
 * last egress ends. The stream page's readings arrive through `addRendererSample`.
 */

const TICK_MS = 3000;
const REACH_EVERY_MS = 15_000;

type Info = Awaited<ReturnType<Awaited<ReturnType<typeof egressClient>>['listEgress']>>[number];
const ms = (ns: bigint | number | undefined): number => (ns ? Number(BigInt(ns) / BigInt(1_000_000)) : 0);

function readingOf(e: Info): EgressReading {
  return {
    egressId: e.egressId, status: Number(e.status), error: e.error ?? '',
    results: e.streamResults.map((r) => ({ url: r.url, status: Number(r.status), error: r.error ?? '', startedAt: ms(r.startedAt), retries: r.retries ?? 0, lastRetryAt: ms(r.lastRetryAt) })),
  };
}

/** Start watching an egress this process just started (or changed). `urls` are its push addresses, kept for retries only. */
export function watchStream(room: string, egressId: string, format: StreamFormat, urls: string[] | null, quality?: '720p' | '1080p'): void {
  const now = Date.now();
  const r = roomFor(room, now);
  r.egresses.set(egressId, { egressId, format, urls, done: false, reachable: true, checkedAt: now, ...(quality ? { quality } : {}) });
  urls?.forEach((u, i) => r.dests.set(`${egressId}:${i}`, newDest(egressId, i, u, format, platformOf(u), targetHost(u), now)));
  if (!r.timer) r.timer = setInterval(() => void tick(room), TICK_MS);
  noteWorkerIdle('stream-health', false);
}

/** The host added or removed addresses on a running egress (Go live panel). */
export function noteStreamUpdate(egressId: string, addUrls: string[], removeUrls: string[]): void {
  const r = allRooms().find((x) => x.egresses.has(egressId));
  const e = r?.egresses.get(egressId);
  if (!r || !e?.urls) return;
  const now = Date.now();
  removeUrls.forEach((u) => {
    const d = [...r.dests.values()].find((x) => x.egressId === egressId && x.url === u);
    if (d) { setDestState(d, 'ended', now); d.removed = true; d.url = null; }
  });
  addUrls.forEach((u) => {
    const i = e.urls!.length;
    e.urls!.push(u);
    r.dests.set(`${egressId}:${i}`, newDest(egressId, i, u, e.format, platformOf(u), targetHost(u), now));
  });
}

/** After a backend restart: adopt the running streams of this room (addresses unknown). */
export async function ensureWatching(room: string): Promise<void> {
  if (getRoom(room)) return;
  const list = await (await egressClient()).listEgress({ roomName: room, active: true }).catch(() => [] as Info[]);
  // A private test stream (testStreamController) goes to nobody: it has no health to watch.
  const streams = list.filter((e) => e.streamResults.length > 0 && !e.streamResults.every((x) => isTestStreamUrl(x.url)));
  if (!streams.length || getRoom(room)) return;
  for (const e of streams) {
    const format = formatOfLayout(e.request.case === 'roomComposite' ? e.request.value.layout : undefined);
    watchStream(room, e.egressId, format, null);
    const r = getRoom(room)!;
    e.streamResults.forEach((x, i) => r.dests.set(`${e.egressId}:${i}`, newDest(e.egressId, i, null, format, platformOf(x.url), targetHost(x.url), Date.now())));
  }
}

async function retryOnEgress(egressId: string, url: string): Promise<boolean> {
  const client = await egressClient();
  await client.updateStream(egressId, [], [url]).catch(() => undefined);
  try {
    await client.updateStream(egressId, [url], []);
    return true;
  } catch (error) {
    logger.warn('Stream destination retry failed', { egressId, error: (error as Error).message });
    return false;
  }
}

/** Apply one reading of a destination: state, events, and the automatic retry. */
async function applyDest(d: DestRuntime, e: EgressReading, eg: EgressRuntime, resultIndex: number, now: number): Promise<void> {
  const result = e.results[resultIndex];
  // Just added and not reported yet: keep what it shows (connecting).
  if (!result && e.status === 1) return;
  const read = result ? readResult(e, result, now, eg.reachable) : { state: 'ended' as const };
  // A destination newly failed: the egress-failure rate in /health/ready and docs/OPS_MONITORING.md.
  if (read.state === 'failed' && d.state !== 'failed' && d.state !== 'reconnecting') bump('egress-failure');
  if (d.retry.nextAt !== null && read.state === 'failed') {
    setDestState(d, 'reconnecting', now, undefined, `Trying again in ${Math.max(1, Math.ceil((d.retry.nextAt - now) / 1000))} s.`);
  } else {
    setDestState(d, read.state, now, read.reason, read.text);
  }
  if (read.state === 'live') d.retry = onLive(d.retry, now);
  // Only a running egress can take an address back; a stopped one waits for the host's Retry.
  if (read.state === 'failed' && e.status === 1) d.retry = onFailed(d.retry, read.reason, now);
  if (retryDue(d.retry, now) && d.url && e.status === 1) {
    d.retry = onTried(d.retry);
    setDestState(d, 'reconnecting', now, undefined, 'Trying again now.');
    await retryOnEgress(d.egressId, d.url);
  } else if (retryDue(d.retry, now)) {
    d.retry = { ...d.retry, nextAt: null };
  }
}

async function reachable(eg: EgressRuntime, now: number): Promise<void> {
  if (now - eg.checkedAt < REACH_EVERY_MS) return;
  eg.checkedAt = now;
  eg.reachable = await workerAnswers(await egressClient(), eg.egressId);
}

async function readRoom(r: RoomRuntime, now: number): Promise<void> {
  const list = await (await egressClient()).listEgress({ roomName: r.room });
  for (const eg of r.egresses.values()) {
    const info = list.find((x) => x.egressId === eg.egressId);
    if (!info) {
      eg.done = true;
      [...r.dests.values()].filter((d) => d.egressId === eg.egressId && d.state !== 'failed').forEach((d) => setDestState(d, 'ended', now));
      continue;
    }
    const e = readingOf(info);
    eg.done = e.status >= 2;
    if (!eg.done) await reachable(eg, now);
    const dests = [...r.dests.values()].filter((d) => d.egressId === eg.egressId);
    const order = eg.urls ? matchResults(eg.urls, e.results.map((x) => x.url)) : dests.map((d) => d.index);
    for (const d of dests) {
      if (d.removed) continue;
      await applyDest(d, e, eg, order[d.index] ?? -1, now);
    }
  }
}

function push(room: string, snap: StreamHealthSnapshot): void {
  getIOSafe()?.to(`studio:${room}:control`).emit('stream-health', snap);
}

async function finish(r: RoomRuntime, now: number): Promise<void> {
  trackEpisodes(r, [], now);
  dropRoom(r.room);
  if (!allRooms().length) noteWorkerIdle('stream-health', true);
  const dests = [...r.dests.values()];
  if (!dests.some((d) => d.events.some((ev) => ev.state === 'live' || ev.state === 'failed'))) return;
  const report = buildReport({ startedAt: r.startedAt, endedAt: now, dests: dests.map((d) => ({ platform: d.platform, host: d.host, format: d.format, events: d.events })), episodes: r.episodes, stats: r.stats });
  try {
    await StreamReport.create({ sessionId: r.room, ...report, startedAt: new Date(report.startedAt), endedAt: new Date(report.endedAt) });
    logger.info('Stream report saved', { sessionId: r.room, destinations: report.destinations.length });
  } catch (error) {
    logger.warn('Stream report not saved', { sessionId: r.room, error: (error as Error).message });
  }
}

const busy = new Set<string>();
/** A failed destination stays retryable this long after its stream ended. */
const RETRY_GRACE_MS = 120_000;

function canFinish(r: RoomRuntime, now: number): boolean {
  if (![...r.egresses.values()].every((e) => e.done)) return false;
  const dests = [...r.dests.values()];
  if (dests.some((d) => d.retry.nextAt !== null)) return false;
  return !dests.some((d) => d.state === 'failed' && d.url && now - d.since < RETRY_GRACE_MS);
}

async function tick(room: string): Promise<void> {
  const r = getRoom(room);
  if (!r || busy.has(room)) return;
  busy.add(room);
  await runInContext({ feature: 'stream-health', session: hashed(room) }, () => tickRoom(r, room));
}

async function tickRoom(r: RoomRuntime, room: string): Promise<void> {
  try {
    const now = Date.now();
    await readRoom(r, now);
    const snap = snapshotOf(r, room, now);
    trackEpisodes(r, roomAlerts(r, snap.destinations, now), now);
    push(room, snap);
    if (canFinish(r, now)) await finish(r, now);
    noteWorker('stream-health', true);
  } catch (error) {
    noteWorker('stream-health', false, error);
    logger.warn('Stream health check failed', { sessionId: room, error: (error as Error).message });
  } finally {
    busy.delete(room);
  }
}

/** One reading from the stream page of this room's `format` canvas. */
export async function addRendererSample(room: string, format: StreamFormat, sample: HealthSample): Promise<void> {
  await ensureWatching(room);
  const r = getRoom(room);
  if (r) addReading(r, format, sample);
}

export function healthSnapshot(room: string): StreamHealthSnapshot {
  return snapshotOf(getRoom(room), room, Date.now());
}

export type RetryOutcome = { ok: true } | { ok: false; status: number; message: string } | { ok: 'restart'; url: string; fromEgressId: string; format: StreamFormat; quality?: '720p' | '1080p' };

/** The host pressed "Retry this destination". A stopped egress needs a new one, which the caller starts. */
export async function retryDestination(room: string, destId: string): Promise<RetryOutcome> {
  const r = getRoom(room);
  const d = r?.dests.get(destId);
  if (!r || !d) return { ok: false, status: 404, message: 'That destination is not part of this stream any more.' };
  if (!d.url) return { ok: false, status: 409, message: 'Stop and start the stream again to retry this one.' };
  const now = Date.now();
  d.retry = onManualRetry();
  const eg = r.egresses.get(d.egressId);
  if (eg?.done) {
    setDestState(d, 'ended', now);
    return { ok: 'restart', url: d.url, fromEgressId: d.egressId, format: d.format, ...(eg.quality ? { quality: eg.quality } : {}) };
  }
  setDestState(d, 'reconnecting', now, undefined, 'Trying again now.');
  const ok = await retryOnEgress(d.egressId, d.url);
  push(room, healthSnapshot(room));
  return ok ? { ok: true } : { ok: false, status: 502, message: 'The stream server would not take it back. Try again in a moment.' };
}
