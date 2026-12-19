import { logger } from '../../utils/logger';
import { egressClient } from '../livekitServer';
import { getIOSafe } from '../socketService';
import { workerAnswers } from '../liveStreams';
import { isTestStreamUrl } from '../../controllers/testStreamController';
import { formatOfLayout, platformOf, targetHost } from '../liveView';
import { matchResults, readResult } from '../../utils/streamHealth/destStatus';
import { onFailed, onLive, onManualRetry, onTried, retryDue } from '../../utils/streamHealth/retry';
import { buildReport } from '../../utils/streamHealth/report';
import type { DestReading, EgressReading, HealthSample, ResultReading, StreamFormat } from '../../utils/streamHealth/types';
import { relayView, retryAddress, stepRecovery } from '../../utils/streamHealth/recovery';
import { adoptRelays, relayStatus, retryRelay } from '../streamDelay';
import type { DeliveryMeta } from '../streamDelivery';
import { loadDelivery, saveDelivery, stoppedOnPurpose } from './persist';
import { StreamReport } from '../../models/StreamReport';
import { noteWorker, noteWorkerIdle } from '../monitoring/jobs';
import { bump } from '../monitoring/signals';
import { runInContext } from '../monitoring/context';
import { hashed } from '../monitoring/tags';
import {
  addReading, allRooms, dropRoom, getRoom, newDest, roomAlerts, roomFor, setDestState, snapshotOf, trackEpisodes,
  type DestDelivery, type DestRuntime, type EgressRuntime, type RoomRuntime, type StreamHealthSnapshot,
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

/** A destination's runtime from its delivery plan (services/streamDelivery.ts); `base` is its output index offset. */
function destFor(egressId: string, i: number, url: string | null, format: StreamFormat, meta: DeliveryMeta | undefined, base: number, now: number): DestRuntime {
  if (!meta) return newDest(egressId, i, url, format, url ? platformOf(url) : 'Custom', url ? targetHost(url) : '', now);
  const delivery: DestDelivery = {
    delaySec: meta.delaySec, relayId: meta.relayId, mainUrl: meta.relayId ? null : url, backupUrl: meta.relayId ? null : meta.backupUrl, backupMode: meta.backupMode,
    role: meta.role, pairId: meta.pair === null ? null : `${egressId}:${base + meta.pair}`, onBackup: false,
  };
  return newDest(egressId, i, url, format, meta.platform, meta.host, now, delivery);
}

/**
 * Start watching an egress this process just started (or changed). `urls` are its push addresses, kept for retries only;
 * `metas` say how each is delivered (delay relay, backup server), saved so another instance reads it the same way.
 */
export function watchStream(room: string, egressId: string, format: StreamFormat, urls: string[] | null, quality?: '720p' | '1080p', metas?: DeliveryMeta[]): void {
  const now = Date.now();
  const r = roomFor(room, now);
  r.egresses.set(egressId, { egressId, format, urls, done: false, reachable: true, checkedAt: now, ...(quality ? { quality } : {}) });
  urls?.forEach((u, i) => r.dests.set(`${egressId}:${i}`, destFor(egressId, i, u, format, metas?.[i], 0, now)));
  if (urls && metas) void saveDelivery(egressId, { urls, metas }).catch((e: Error) => logger.warn('Stream delivery not saved', { error: e.message }));
  if (!r.timer) r.timer = setInterval(() => void tick(room), TICK_MS);
  noteWorkerIdle('stream-health', false);
}

/** The host added or removed addresses on a running egress (Go live panel). */
export function noteStreamUpdate(egressId: string, addUrls: string[], removeUrls: string[], metas?: DeliveryMeta[]): void {
  const r = allRooms().find((x) => x.egresses.has(egressId));
  const e = r?.egresses.get(egressId);
  if (!r || !e?.urls) return;
  const now = Date.now();
  removeUrls.forEach((u) => {
    const d = [...r.dests.values()].find((x) => x.egressId === egressId && x.url === u);
    if (d) { setDestState(d, 'ended', now); d.removed = true; d.url = null; }
  });
  const base = e.urls.length;
  addUrls.forEach((u, n) => {
    const i = e.urls!.length;
    e.urls!.push(u);
    r.dests.set(`${egressId}:${i}`, destFor(egressId, i, u, e.format, metas?.[n], base, now));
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
    // Saved when it started: its addresses and delivery, so retries, failover and delayed rows still work here.
    const saved = await loadDelivery(e.egressId).catch(() => null);
    if (saved) { watchStream(room, e.egressId, format, saved.urls, undefined, saved.metas); continue; }
    watchStream(room, e.egressId, format, null);
    const r = getRoom(room)!;
    e.streamResults.forEach((x, i) => r.dests.set(`${e.egressId}:${i}`, newDest(e.egressId, i, null, format, platformOf(x.url), targetHost(x.url), Date.now())));
  }
  void adoptRelays().catch(() => undefined);
}

async function retryOnEgress(egressId: string, url: string, next = url): Promise<boolean> {
  const client = await egressClient();
  await client.updateStream(egressId, [], [url]).catch(() => undefined);
  try {
    await client.updateStream(egressId, [next], []);
    return true;
  } catch (error) {
    logger.warn('Stream destination retry failed', { egressId, error: (error as Error).message });
    return false;
  }
}

/** Move a destination to what it reads now, and keep the reconnect line ("Reconnected to YouTube after 4 s"). */
function show(d: DestRuntime, read: DestReading, now: number, upAt?: number): void {
  const prev = d.state;
  setDestState(d, read.state, now, read.reason, read.text);
  const next = stepRecovery({ downSince: d.downSince, lastLiveAt: d.lastLiveAt, notice: d.notice }, prev, d.state, d.platform, now, upAt);
  d.downSince = next.downSince;
  d.lastLiveAt = next.lastLiveAt;
  d.notice = next.notice;
}

/** A stream that ended without anyone stopping it is a failure the host sees (never silently stop). */
async function endedRead(eg: EgressRuntime, d: DestRuntime): Promise<DestReading> {
  eg.onPurpose ??= await stoppedOnPurpose(eg.egressId).catch(() => true);
  if (eg.onPurpose || d.state === 'connecting' || d.state === 'ended') return { state: 'ended' };
  return { state: 'failed', reason: 'worker', text: 'The stream stopped on our side without anyone stopping it. Retry starts it again.' };
}

/** The egress leg's reading, with a delayed destination's relay on top. */
async function readDest(d: DestRuntime, e: EgressReading, eg: EgressRuntime, result: ResultReading | undefined, now: number): Promise<{ egress: DestReading; shown: DestReading }> {
  let egress: DestReading = result ? readResult(e, result, now, eg.reachable) : { state: 'ended' };
  if (egress.state === 'ended' && !d.delivery.relayId) egress = await endedRead(eg, d);
  if (!d.delivery.relayId) return { egress, shown: egress };
  const relay = await relayStatus(d.delivery.relayId).catch(() => null);
  const playingOut = egress.state === 'ended' && relay?.state === 'live';
  d.delivery.onBackup = Boolean(relay?.onBackup);
  return { egress, shown: relayView(egress, relay, d.delivery.delaySec, now, playingOut) };
}

/** Apply one reading of a destination: state, events, and the automatic retry. */
async function applyDest(d: DestRuntime, e: EgressReading, eg: EgressRuntime, resultIndex: number, now: number): Promise<void> {
  const result = e.results[resultIndex];
  // Just added and not reported yet: keep what it shows (connecting).
  if (!result && e.status === 1) return;
  const { egress: read, shown } = await readDest(d, e, eg, result, now);
  // A destination newly failed: the egress-failure rate in /health/ready and docs/OPS_MONITORING.md.
  if (shown.state === 'failed' && d.state !== 'failed' && d.state !== 'reconnecting') bump('egress-failure');
  if (d.retry.nextAt !== null && read.state === 'failed') {
    show(d, { state: 'reconnecting', text: `Trying again in ${Math.max(1, Math.ceil((d.retry.nextAt - now) / 1000))} s.` }, now);
  } else {
    show(d, shown, now, result?.retries && result.lastRetryAt ? result.lastRetryAt : undefined);
  }
  if (read.state === 'live') d.retry = onLive(d.retry, now);
  // Only a running egress can take an address back; a stopped one waits for the host's Retry.
  if (read.state === 'failed' && e.status === 1) d.retry = onFailed(d.retry, read.reason, now);
  if (retryDue(d.retry, now) && d.url && e.status === 1) await retryNow(d, eg, now);
  else if (retryDue(d.retry, now)) d.retry = { ...d.retry, nextAt: null };
}

/** The automatic try: the same address, or (failing over) the platform's other server. */
async function retryNow(d: DestRuntime, eg: EgressRuntime, now: number): Promise<void> {
  d.retry = onTried(d.retry);
  const from = d.url as string;
  const dl = d.delivery;
  const to = retryAddress(from, dl.mainUrl, dl.backupUrl, dl.role === 'main' && !dl.pairId ? dl.backupMode : 'off');
  setDestState(d, 'reconnecting', now, undefined, to.onBackup ? 'Trying the backup server now.' : 'Trying again now.');
  if (await retryOnEgress(d.egressId, from, to.url)) {
    d.url = to.url;
    dl.onBackup = to.onBackup;
    if (eg.urls) eg.urls[d.index] = to.url;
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
      for (const d of [...r.dests.values()].filter((x) => x.egressId === eg.egressId && x.state !== 'failed' && !x.removed)) {
        show(d, d.delivery.relayId ? { state: 'ended' } : await endedRead(eg, d), now);
      }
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
  const report = buildReport({ startedAt: r.startedAt, endedAt: now, dests: dests.filter((d) => d.delivery.role === 'main').map((d) => ({ platform: d.platform, host: d.host, format: d.format, events: d.events })), episodes: r.episodes, stats: r.stats });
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
  // A delayed destination still playing out its last seconds.
  if (dests.some((d) => d.delivery.relayId && d.state === 'live')) return false;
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

export type RetryOutcome = { ok: true } | { ok: false; status: number; message: string }
  | { ok: 'restart'; url: string; fromEgressId: string; format: StreamFormat; quality?: '720p' | '1080p'; meta: DeliveryMeta };

/** A destination's delivery as the plan named it, for a restart on a new egress (Retry after its stream stopped). */
function metaOf(d: DestRuntime): DeliveryMeta {
  const dl = d.delivery;
  return { platform: d.platform, host: d.host, delaySec: dl.delaySec, relayId: dl.relayId, backupUrl: dl.backupUrl, backupMode: dl.backupMode, role: 'main', pair: null };
}

/** The host pressed "Retry this destination". A stopped egress needs a new one, which the caller starts. */
export async function retryDestination(room: string, destId: string): Promise<RetryOutcome> {
  const r = getRoom(room);
  const d = r?.dests.get(destId);
  if (!r || !d) return { ok: false, status: 404, message: 'That destination is not part of this stream any more.' };
  if (!d.url) return { ok: false, status: 409, message: 'Stop and start the stream again to retry this one.' };
  const now = Date.now();
  d.retry = onManualRetry();
  const eg = r.egresses.get(d.egressId);
  // A delayed destination whose relay gave up: the relay tries again (the egress leg to it is fine).
  if (d.delivery.relayId && !eg?.done && (await relayStatus(d.delivery.relayId))?.state === 'failed') {
    await retryRelay(d.delivery.relayId);
    setDestState(d, 'reconnecting', now, undefined, 'Trying again now.');
    push(room, healthSnapshot(room));
    return { ok: true };
  }
  if (eg?.done) {
    setDestState(d, 'ended', now);
    // A delayed destination restarts only while its relay is still there (it waits 30 s for the stream to come back).
    if (d.delivery.relayId && !(await relayStatus(d.delivery.relayId))) {
      return { ok: false, status: 409, message: 'The delay for this destination has ended. Go live again to bring it back.' };
    }
    // Restarted on the main server: the backup stays the next try.
    const url = d.delivery.mainUrl ?? d.url;
    return { ok: 'restart', url, fromEgressId: d.egressId, format: d.format, meta: metaOf(d), ...(eg.quality ? { quality: eg.quality } : {}) };
  }
  setDestState(d, 'reconnecting', now, undefined, 'Trying again now.');
  const ok = await retryOnEgress(d.egressId, d.url);
  push(room, healthSnapshot(room));
  return ok ? { ok: true } : { ok: false, status: 502, message: 'The stream server would not take it back. Try again in a moment.' };
}
