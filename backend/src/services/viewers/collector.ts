import { logger } from '../../utils/logger';
import {
  CUE_WATCH, SAMPLE_MS, downsample, liveTotal, summarize,
  type LiveDest, type Reading,
} from '../../utils/viewerStats';
import type { ViewerDest } from '../../models/ViewerStats';
import { adapterFor, type AdapterSet, type ViewerAdapter } from './adapters';
import type { PresenceStore } from './presence';
import type { OpenRun, ViewerRunStore } from './runStore';

/**
 * Counts the viewers of a session's live stream from start to end (tracker
 * ana-live-viewers). Every ~30 s it asks LiveKit which platforms the stream
 * goes to, reads each one through its adapter (services/viewers/adapters.ts),
 * saves the readings, and pushes `viewers` to the host and producers (the
 * studio's top-bar count). When nothing has gone out for two ticks in a row
 * the stream is over: the average, peak, watch time and distinct viewers are
 * worked out from the full readings, which are then thinned for the recap
 * chart. One server process owns a run; after a restart the studio's live
 * poll adopts it again (ensureViewerRun), and a run nobody owns any more is
 * closed from its saved readings when the recap is read (settleStale).
 */

export interface LivePayload { sessionId: string; live: boolean; total: number | null; dests: LiveDest[]; at: number }

export interface CollectorDeps {
  store: ViewerRunStore;
  presence: PresenceStore;
  adapters: AdapterSet;
  /** Platforms the stream goes to right now (empty: nothing live), or null when LiveKit could not be asked. */
  livePlatforms(sessionId: string): Promise<string[] | null>;
  /** Does this session have a registration page (and so Cue's own watch page)? */
  hasWatchPage(sessionId: string): Promise<boolean>;
  push(payload: LivePayload): void;
  onTick?(ok: boolean, error?: unknown): void;
  onIdle?(idle: boolean): void;
}

/** Ticks with nothing live before the stream counts as ended (a one-tick blip is not an end). */
const END_AFTER_TICKS = 2;
/** Ticks LiveKit may fail to answer before the run is closed anyway. */
const GIVE_UP_AFTER_ERRORS = 10;
/** An open run not read for this long belongs to no process any more. */
export const STALE_MS = 3 * 60_000;

interface Run {
  id: string; sessionId: string; hostId: string; startedAt: number;
  lastLiveAt: number; watchPage: boolean;
  dests: Map<string, LiveDest>; lastRead: Map<string, number>; unique: Map<string, number>;
  missing: number; errors: number; busy: boolean; timer: NodeJS.Timeout | null;
}

const runs = new Map<string, Run>();
const starting = new Map<string, Promise<void>>();
let deps: CollectorDeps | null = null;

/** The app wires its deps at first use; checks pass their own. */
export function setCollectorDeps(d: CollectorDeps): void { deps = d; }

async function depsOf(): Promise<CollectorDeps> {
  if (!deps) deps = (await import('./collectorDeps')).appCollectorDeps();
  return deps;
}

export const isCollecting = (sessionId: string): boolean => runs.has(sessionId);

/** The stream started (or the studio found it live after a restart): count it. Safe to call often. */
export async function ensureViewerRun(sessionId: string, hostId: string, now = Date.now()): Promise<void> {
  if (runs.has(sessionId)) return;
  const pending = starting.get(sessionId);
  if (pending) return pending;
  const p = begin(sessionId, hostId, now).finally(() => starting.delete(sessionId));
  starting.set(sessionId, p);
  return p;
}

async function begin(sessionId: string, hostId: string, now: number): Promise<void> {
  const d = await depsOf();
  let adopt: OpenRun | null = null;
  for (const o of await d.store.open(sessionId)) {
    const fresh = now - (o.lastReadAt ?? o.startedAt) < STALE_MS;
    if (fresh && !adopt) adopt = o;
    else await closeFromStore(d, o, o.lastReadAt ?? o.startedAt);
  }
  const startedAt = adopt?.startedAt ?? now;
  const id = adopt?.id ?? await d.store.create(sessionId, hostId, now);
  // A new stream counts distinct viewers from zero.
  if (!adopt) await d.presence.clear(sessionId, CUE_WATCH).catch(() => undefined);
  const watchPage = await d.hasWatchPage(sessionId).catch(() => false);
  const run: Run = {
    id, sessionId, hostId: adopt?.hostId ?? hostId, startedAt, lastLiveAt: now, watchPage,
    dests: new Map(), lastRead: new Map(), unique: new Map(), missing: 0, errors: 0, busy: false, timer: null,
  };
  runs.set(sessionId, run);
  d.onIdle?.(false);
  run.timer = setInterval(() => void tick(sessionId), SAMPLE_MS);
  await tick(sessionId, now);
}

function adaptersOf(d: CollectorDeps, run: Run, platforms: string[]): ViewerAdapter[] {
  const list: ViewerAdapter[] = run.watchPage ? [d.adapters.cue] : [];
  for (const p of platforms) {
    const a = adapterFor(d.adapters, p);
    if (!list.some((x) => x.key === a.key)) list.push(a);
  }
  return list;
}

/** Read every adapter that is due; the readings this tick produced. */
async function readAll(run: Run, list: ViewerAdapter[], now: number): Promise<Array<Reading & { d: string }>> {
  const out: Array<Reading & { d: string }> = [];
  for (const a of list) {
    const last = run.lastRead.get(a.key);
    if (last !== undefined && now - last < a.everyMs - 1000) continue;
    run.lastRead.set(a.key, now);
    try {
      const r = await a.read({ sessionId: run.sessionId, hostId: run.hostId, now });
      run.dests.set(a.key, { key: a.key, label: a.label, status: r.status, n: r.n });
      if (typeof r.unique === 'number') run.unique.set(a.key, r.unique);
      if (r.status === 'counting' && r.n !== null) out.push({ d: a.key, at: now - run.startedAt, n: r.n });
    } catch (error) {
      run.dests.set(a.key, { key: a.key, label: a.label, status: 'error', n: null });
      logger.debug('Viewer count read failed', { source: a.key, error: (error as Error).message });
    }
  }
  return out;
}

async function tick(sessionId: string, now = Date.now()): Promise<void> {
  const run = runs.get(sessionId);
  if (!run || run.busy) return;
  run.busy = true;
  const d = await depsOf();
  try {
    const platforms = await d.livePlatforms(sessionId);
    if (platforms === null) {
      if (++run.errors >= GIVE_UP_AFTER_ERRORS) await finish(run, run.lastLiveAt);
      return;
    }
    run.errors = 0;
    if (!platforms.length) {
      if (++run.missing >= END_AFTER_TICKS) await finish(run, run.lastLiveAt);
      return;
    }
    run.missing = 0;
    run.lastLiveAt = now;
    const readings = await readAll(run, adaptersOf(d, run, platforms), now);
    await d.store.append(run.id, readings, [...run.dests.values()], now);
    d.push(liveSnapshot(sessionId, now));
    d.onTick?.(true);
  } catch (error) {
    d.onTick?.(false, error);
    logger.warn('Viewer count tick failed', { error: (error as Error).message });
  } finally {
    run.busy = false;
  }
}

/** Summary and thinned points per destination, from the full readings. */
export function recapDests(readings: Array<Reading & { d: string }>, known: ViewerDest[] | LiveDest[], endAt: number, unique: Map<string, number>): ViewerDest[] {
  const keys = [...new Set([...known.map((k) => k.key), ...readings.map((r) => r.d)])];
  return keys.map((key) => {
    const k = known.find((x) => x.key === key);
    const rs = readings.filter((r) => r.d === key).map(({ at, n }) => ({ at, n }));
    return {
      key, label: k?.label ?? key, status: rs.length ? 'counting' : (k?.status ?? 'unsupported'),
      summary: summarize(rs, endAt, unique.get(key) ?? null),
      points: downsample(rs),
    };
  });
}

async function finish(run: Run, endedAt: number): Promise<void> {
  const d = await depsOf();
  if (run.timer) clearInterval(run.timer);
  runs.delete(run.sessionId);
  if (!runs.size) d.onIdle?.(true);
  try {
    if (run.watchPage) run.unique.set(CUE_WATCH, await d.presence.unique(run.sessionId, CUE_WATCH));
    const readings = await d.store.readings(run.id);
    await d.store.finish(run.id, endedAt, recapDests(readings, [...run.dests.values()], endedAt - run.startedAt, run.unique));
    if (run.watchPage) await d.presence.clear(run.sessionId, CUE_WATCH);
    logger.info('Viewer recap saved', { sessionId: run.sessionId });
  } catch (error) {
    logger.warn('Viewer recap not saved', { sessionId: run.sessionId, error: (error as Error).message });
  }
  d.push({ sessionId: run.sessionId, live: false, total: null, dests: [], at: endedAt });
}

/** Close a run that has no process counting it, from what it saved. Distinct viewers are lost with its process. */
async function closeFromStore(d: CollectorDeps, o: OpenRun, endedAt: number): Promise<void> {
  const readings = await d.store.readings(o.id);
  await d.store.finish(o.id, endedAt, recapDests(readings, [], endedAt - o.startedAt, new Map()));
}

/** Before showing the recap: close this session's runs that stopped being counted. */
export async function settleStale(sessionId: string, now = Date.now()): Promise<void> {
  if (runs.has(sessionId)) return;
  const d = await depsOf();
  for (const o of await d.store.open(sessionId)) {
    const last = o.lastReadAt ?? o.startedAt;
    if (now - last >= STALE_MS) await closeFromStore(d, o, last);
  }
}

/** What the studio's count shows now. */
export function liveSnapshot(sessionId: string, now = Date.now()): LivePayload {
  const run = runs.get(sessionId);
  const dests = run ? [...run.dests.values()] : [];
  return { sessionId, live: Boolean(run), total: liveTotal(dests), dests, at: now };
}

/** Checks: run one tick now instead of waiting for the timer. */
export const tickNow = (sessionId: string, now: number): Promise<void> => tick(sessionId, now);

/** Checks: stop every timer. */
export function stopAll(): void {
  for (const r of runs.values()) if (r.timer) clearInterval(r.timer);
  runs.clear();
}
