import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { env } from '../../config/env';
import { logger } from '../../utils/logger';
import { open, seal } from '../../utils/secretBox';
import { withPublishLogin } from '../../utils/mediaPublish';
import { readJson, studioStore, updateJson } from '../studioStore';
import { INSTANCE_ID, redisLeaseStore, type LeaseStore } from '../streamChat/lease';
import { noteWorker, noteWorkerIdle } from '../monitoring/jobs';
import { systemLookup } from '../urlImport/safeFetch';
import { resolvePublic } from '../urlImport/ssrfGuard';
import { processDeps } from './processDeps';
import { DelayRelay, type RelayDeps, type RelaySpec, type RelayStatus } from './relay';
import type { BackupMode } from '../../utils/streamHealth/backup';

/**
 * The delay relays of this API process (utils/streamDelay.ts has the
 * mechanism, relay.ts one relay). A relay is opened before its egress starts
 * (the egress pushes to the relay's path on Cue's media server), stepped
 * every second, and ends by itself once the stream is over and played out.
 *
 * Several API instances: each relay's spec is kept sealed in the studio store
 * (the platform address and key never in clear text, never logged) with a
 * Redis lease held by the instance that runs it. Its status is published for
 * the others (stream health may be read on any instance); a stop or Retry
 * asked on another instance is left as a flag the owner picks up. When an
 * instance dies its lease runs out and another adopts the relay (the delay
 * buffer is on the dead instance's disk, so the adopter buffers again from
 * the live point: viewers see a pause of the delay's length).
 */

const SPEC_TTL_S = 24 * 3600;
const LEASE_MS = 30_000;
const RENEW_MS = 10_000;
const STATUS_TTL_S = 40;
const INDEX_KEY = 'live:relays';

const hashed = (id: string): string => crypto.createHash('sha256').update(id).digest('hex').slice(0, 32);
const specKey = (id: string): string => `live:relay:${hashed(id)}`;
const statusKey = (id: string): string => `live:relay:status:${hashed(id)}`;
const flagKey = (id: string): string => `live:relay:flag:${hashed(id)}`;
const leaseKey = (id: string): string => `live:relay:lease:${hashed(id)}`;

export const delayConfigured = (): boolean => Boolean(env.STREAM_DELAY_INGEST_URL);

const base = (u: string): string => u.replace(/\/+$/, '');
const pathOf = (id: string): string => `d-${id}`;

/** The relay a push address belongs to (the address egress was given for a delayed destination), or null. */
export function relayIdOfUrl(url: string): string | null {
  if (!delayConfigured()) return null;
  const prefix = `${base(env.STREAM_DELAY_INGEST_URL)}/d-`;
  if (!url.startsWith(prefix)) return null;
  const id = url.slice(prefix.length).split('?')[0];
  return /^[A-Za-z0-9_-]{24}$/.test(id) ? id : null;
}

interface Stored { sealed: string; sessionId: string }
interface Local { relay: DelayRelay; sessionId: string; renewedAt: number }

const local = new Map<string, Local>();
let leases: LeaseStore | null = null;
const leaseStore = (): LeaseStore => (leases ??= redisLeaseStore());
let timer: NodeJS.Timeout | null = null;
let lastRenew = 0;

/** Checks and tests swap the machine side (ffmpeg, files) and the lease store. */
let depsOverride: RelayDeps | null = null;
export function setRelayDepsForChecks(deps: RelayDeps | null, store?: LeaseStore): void {
  depsOverride = deps;
  if (store) leases = store;
}

function productionTargetCheck(url: string): Promise<string | null> {
  if (env.NODE_ENV !== 'production') return Promise.resolve(null);
  let host = '';
  try { host = new URL(url).hostname; } catch { return Promise.resolve('That stream address cannot be read.'); }
  return resolvePublic(host, systemLookup).then(() => null, () => 'The stream address points inside a private network.');
}

const deps = (): RelayDeps => depsOverride ?? processDeps(env.STREAM_DELAY_FFMPEG, productionTargetCheck);
const relayDir = (id: string): string => path.join(env.STREAM_DELAY_DIR || os.tmpdir(), 'cue-delay', hashed(id));

export interface OpenRelay { target: string; backupUrl: string | null; backupMode: BackupMode; delaySec: number; platform: string }

/**
 * Opens a relay for one delayed destination of `sessionId`; returns the
 * address egress pushes to (with the publish login), or a plain reason.
 */
export async function openRelay(sessionId: string, o: OpenRelay): Promise<{ relayId: string; ingestUrl: string } | string> {
  if (!delayConfigured()) return 'Stream delay is not set up on this server yet. Set the delay to Off to go live on this destination now.';
  if (local.size >= env.STREAM_DELAY_MAX_RELAYS) return 'Too many delayed streams are running right now. Set the delay to Off, or try again in a few minutes.';
  const id = crypto.randomBytes(18).toString('base64url');
  const pull = base(env.STREAM_DELAY_PULL_URL || env.STREAM_DELAY_INGEST_URL);
  const spec: RelaySpec = {
    id, pullUrl: withPublishLogin(`${pull}/${pathOf(id)}`, env.MEDIA_PUBLISH_USER, env.MEDIA_PUBLISH_PASS),
    target: o.target, backupUrl: o.backupUrl, backupMode: o.backupMode, delaySec: o.delaySec, platform: o.platform,
  };
  const stored: Stored = { sealed: seal(JSON.stringify(spec)), sessionId };
  await studioStore().set(specKey(id), JSON.stringify(stored), SPEC_TTL_S);
  await updateJson<string[], void>(INDEX_KEY, SPEC_TTL_S, [], (cur) => ({ next: [...cur.filter((x) => x !== hashed(id)), hashed(id)], result: undefined }));
  await leaseStore().claim(leaseKey(id), INSTANCE_ID, LEASE_MS);
  run(spec, sessionId);
  logger.info('Stream delay relay opened', { relay: hashed(id).slice(0, 8), delaySec: o.delaySec, platform: o.platform });
  const ingest = withPublishLogin(`${base(env.STREAM_DELAY_INGEST_URL)}/${pathOf(id)}`, env.MEDIA_PUBLISH_USER, env.MEDIA_PUBLISH_PASS);
  return { relayId: id, ingestUrl: ingest };
}

function run(spec: RelaySpec, sessionId: string): void {
  local.set(spec.id, { relay: new DelayRelay(spec, relayDir(spec.id), deps(), Date.now()), sessionId, renewedAt: Date.now() });
  if (!timer) timer = setInterval(() => void tick(), 1000);
  noteWorkerIdle('stream-delay', false);
}

async function forget(id: string): Promise<void> {
  local.delete(id);
  await Promise.all([studioStore().del(specKey(id)), studioStore().del(statusKey(id)), studioStore().del(flagKey(id))]);
  await updateJson<string[], void>(INDEX_KEY, SPEC_TTL_S, [], (cur) => {
    const next = cur.filter((x) => x !== hashed(id));
    return { next: next.length ? next : null, result: undefined };
  });
  await leaseStore().release(leaseKey(id), INSTANCE_ID);
}

/** Flags left by another instance (stop, abort, retry), and the lease and published status. */
async function renew(id: string, l: Local, now: number): Promise<void> {
  const flag = await studioStore().get(flagKey(id));
  if (flag) {
    await studioStore().del(flagKey(id));
    if (flag === 'stop') l.relay.stop();
    else if (flag === 'abort') l.relay.abort();
    else if (flag === 'retry') l.relay.retryNow(now);
  }
  const held = await leaseStore().claim(leaseKey(id), INSTANCE_ID, LEASE_MS);
  if (!held) {
    // Another instance took it over (this one was unreachable): let it run the relay alone.
    logger.warn('Stream delay relay lease lost, stopping here', { relay: hashed(id).slice(0, 8) });
    l.relay.abort();
    local.delete(id);
    return;
  }
  await studioStore().set(statusKey(id), JSON.stringify(l.relay.status()), STATUS_TTL_S);
}

async function tick(): Promise<void> {
  const now = Date.now();
  const renewing = now - lastRenew >= RENEW_MS;
  if (renewing) lastRenew = now;
  try {
    for (const [id, l] of [...local.entries()]) {
      await l.relay.step(now);
      if (l.relay.finished) { await forget(id); logger.info('Stream delay relay ended', { relay: hashed(id).slice(0, 8) }); continue; }
      if (renewing) await renew(id, l, now);
    }
    noteWorker('stream-delay', true);
  } catch (error) {
    noteWorker('stream-delay', false, error);
    logger.warn('Stream delay tick failed', { error: (error as Error).message });
  }
  if (!local.size && timer) { clearInterval(timer); timer = null; noteWorkerIdle('stream-delay', true); }
}

/** The relay's state, from this instance or the one running it; null when nobody runs it. */
export async function relayStatus(id: string): Promise<RelayStatus | null> {
  const l = local.get(id);
  if (l) return l.relay.status();
  return readJson<RelayStatus | null>(statusKey(id), null);
}

async function signal(id: string, what: 'stop' | 'abort' | 'retry'): Promise<void> {
  const l = local.get(id);
  if (l) {
    if (what === 'stop') l.relay.stop();
    else if (what === 'abort') l.relay.abort();
    else l.relay.retryNow(Date.now());
    return;
  }
  await studioStore().set(flagKey(id), what, 3600);
}

/** The stream stopped: play out the buffer, then end. */
export const stopRelay = (id: string): Promise<void> => signal(id, 'stop');
/** The destination was removed, or its egress never started: end now. */
export const abortRelay = (id: string): Promise<void> => signal(id, 'abort');
/** The host pressed Retry on the delayed destination. */
export const retryRelay = (id: string): Promise<void> => signal(id, 'retry');

/**
 * Relays nobody runs any more (their instance died or restarted): the first
 * instance to claim the lease runs them again. Called every 15 s on each API
 * instance with a delay set up, and by stream health when it adopts streams.
 */
export async function adoptRelays(): Promise<number> {
  if (!delayConfigured()) return 0;
  let adopted = 0;
  for (const h of await readJson<string[]>(INDEX_KEY, [])) {
    if ([...local.keys()].some((id) => hashed(id) === h)) continue;
    const stored = await readJson<Stored | null>(`live:relay:${h}`, null);
    if (!stored) continue;
    const spec = JSON.parse(open(stored.sealed)) as RelaySpec;
    if (!(await leaseStore().claim(leaseKey(spec.id), INSTANCE_ID, LEASE_MS))) continue;
    run(spec, stored.sessionId);
    adopted += 1;
    logger.info('Stream delay relay adopted', { relay: h.slice(0, 8) });
  }
  return adopted;
}

let adoptTimer: NodeJS.Timeout | null = null;
export function startRelayAdoption(): void {
  if (!delayConfigured() || adoptTimer) return;
  adoptTimer = setInterval(() => void adoptRelays().catch((e: Error) => logger.warn('Stream delay adoption failed', { error: e.message })), 15_000);
  adoptTimer.unref();
}

/** Shutdown: end this instance's relays and let go of their leases, so another instance adopts them at once. */
export async function releaseRelays(): Promise<void> {
  for (const [id, l] of [...local.entries()]) {
    l.relay.abort();
    local.delete(id);
    await leaseStore().release(leaseKey(id), INSTANCE_ID);
    await deps().removeDir(relayDir(id)).catch(() => undefined);
  }
}

const egressRelaysKey = (egressId: string): string => `live:egress-relays:${egressId}`;

/** Remember which relays an egress feeds, so stopping it (on any instance) plays them out and ends them. */
export function attachRelays(ids: ReadonlyArray<string>, egressId: string): void {
  if (!ids.length) return;
  void updateJson<string[], void>(egressRelaysKey(egressId), SPEC_TTL_S, [], (cur) => ({ next: [...cur, ...ids.map((id) => seal(id))], result: undefined }))
    .catch((e: Error) => logger.warn('Stream delay relays not linked to their stream', { error: e.message }));
}

/** The egress was stopped on purpose: its relays play out the delay, then end. */
export async function stopRelaysOf(egressId: string): Promise<void> {
  const sealed = await readJson<string[]>(egressRelaysKey(egressId), []);
  for (const s of sealed) await stopRelay(open(s));
  if (sealed.length) await studioStore().del(egressRelaysKey(egressId));
}
