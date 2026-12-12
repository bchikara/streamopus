import crypto from 'node:crypto';
import mongoose from 'mongoose';
import Setup, { type ISetup, type ISetupDestination } from '../models/Setup';
import { open, seal } from '../utils/secretBox';
import { streamTargets } from '../utils/streamUrl';
import { canOnDoc } from './workspaceAccess';
import { targetHost } from './liveView';
import { readJson, studioStore, updateJson } from './studioStore';
import { clampDelay } from '../utils/streamDelay';
import { backupModeOf, youtubeBackupOf, type BackupMode } from '../utils/streamHealth/backup';

/**
 * Stream destinations as references (security review 2026-12-01): the
 * host's browser never holds an ingest address with its key, or a key. It
 * names a destination and the server turns the name into the push address
 * at egress start and update, after checking the caller's rights.
 *
 * - `{setupId, destinationId}`: a saved destination with a pasted key. The
 *   caller needs edit rights on the setup (the same rule as
 *   POST /api/setups/:id/use). A signed-in destination has no key to read:
 *   it goes through the go-live prepare, which hands back a handle.
 * - `{handle}`: an opaque, short-lived name the server gave out for one
 *   session and one person: a key typed into the Go live dialog for this
 *   show only (POST /api/livekit/destinations), or a signed-in destination
 *   prepared on the platform (POST /api/social/live/prepare). The address is
 *   kept sealed in the studio store and expires on its own.
 *
 * Each running egress remembers which reference pushes to which address, so
 * a destination switched off while live is removed by its reference even
 * when the address came from a one-off platform broadcast.
 */

export type TargetRef = { setupId: string; destinationId: string } | { handle: string };
/**
 * `platform` and `preset` (setup destinations) pick the encoder settings (utils/streamPresets.ts).
 * `delaySec`, `backupUrl` and `backupMode` say how it is delivered (services/streamDelivery.ts).
 * `egressUrls`: the addresses this reference pushes to on a running egress (a relay, or main + backup).
 */
export interface Resolved {
  ref: string; url: string; platform?: string; preset?: string;
  delaySec?: number; backupUrl?: string | null; backupMode?: BackupMode; egressUrls?: string[];
}

const HANDLE_TTL_S = 12 * 3600;
const EGRESS_TTL_S = 24 * 3600;
const MAX_REFS = 10;
const HANDLE = /^[A-Za-z0-9_-]{24,64}$/;

interface HandleRow { sessionId: string; userId: string; sealed: string; platform: string; delaySec?: number; backupSealed?: string; backupMode?: BackupMode }

/** How a handle's destination is delivered: its delay and the platform's backup server. */
export interface HandleExtra { delaySec?: number; backupUrl?: string | null; backupMode?: BackupMode }

const hashed = (s: string): string => crypto.createHash('sha256').update(s).digest('hex').slice(0, 32);
/** Stored under a hash: a handle is a bearer name and never appears in a key (store warnings log keys). */
const handleKey = (h: string): string => `live:dest:${hashed(h)}`;
const egressKey = (id: string): string => `live:egress:${id}`;

/** The stable name of a reference inside an egress's memory (a handle is hashed, it is a bearer name). */
export function refKey(ref: TargetRef): string {
  return 'handle' in ref ? `h:${hashed(ref.handle)}` : `s:${ref.setupId}:${ref.destinationId}`;
}

/** "••••abcd": the most of a key that is ever shown. */
export const keyHint = (key: string): string => (key ? `••••${key.slice(-4)}` : '');

/** Up to ten well-formed references, or null. */
export function parseRefs(raw: unknown, allowEmpty = false): TargetRef[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_REFS || (!allowEmpty && raw.length === 0)) return null;
  const out: TargetRef[] = [];
  for (const x of raw) {
    const r = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
    if (typeof r.handle === 'string' && HANDLE.test(r.handle)) { out.push({ handle: r.handle }); continue; }
    if (typeof r.setupId === 'string' && typeof r.destinationId === 'string'
      && mongoose.Types.ObjectId.isValid(r.setupId) && mongoose.Types.ObjectId.isValid(r.destinationId)) {
      out.push({ setupId: r.setupId, destinationId: r.destinationId });
      continue;
    }
    return null;
  }
  return out;
}

/** Keep a push address on the server under a new handle for this session and person. */
export async function mintHandle(sessionId: string, userId: string, url: string, platform: string, extra: HandleExtra = {}): Promise<string> {
  const handle = crypto.randomBytes(24).toString('base64url');
  const row: HandleRow = {
    sessionId, userId, sealed: seal(url), platform,
    ...(extra.delaySec ? { delaySec: clampDelay(extra.delaySec) } : {}),
    ...(extra.backupUrl ? { backupSealed: seal(extra.backupUrl) } : {}),
    ...(extra.backupMode ? { backupMode: extra.backupMode } : {}),
  };
  await studioStore().set(handleKey(handle), JSON.stringify(row), HANDLE_TTL_S);
  return handle;
}

export interface Registered { handle: string; platform: string; host: string; keyHint: string }

/** A key typed into the Go live dialog for this show only: checked, sealed and named by a handle. */
export async function registerPasted(sessionId: string, userId: string, body: unknown): Promise<Registered | string> {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const platform = typeof b.platform === 'string' && /^[a-z]{2,20}$/.test(b.platform) ? b.platform : 'custom';
  const url = typeof b.url === 'string' ? b.url.trim() : '';
  const key = typeof b.streamKey === 'string' ? b.streamKey.trim() : '';
  const full = streamTargets([{ url, streamKey: key }]);
  if (!full) return 'The stream address must be an rtmp, rtmps or srt link on the internet.';
  return { handle: await mintHandle(sessionId, userId, full[0], platform), platform, host: targetHost(full[0]), keyHint: keyHint(key) };
}

const findDest = (setup: ISetup, id: string): ISetupDestination | undefined =>
  setup.destinations.find((d) => String((d as ISetupDestination & { _id: unknown })._id) === id);

type SetupCache = Map<string, ISetup | null>;

async function setupFor(cache: SetupCache, userId: string, setupId: string): Promise<ISetup | null> {
  if (!cache.has(setupId)) {
    const s = await Setup.findById(setupId);
    cache.set(setupId, s && (await canOnDoc(userId, s, 'edit')) ? s : null);
  }
  return cache.get(setupId) ?? null;
}

async function resolveOne(ref: TargetRef, userId: string, sessionId: string, cache: SetupCache): Promise<Omit<Resolved, 'ref'>> {
  if ('handle' in ref) {
    const row = await readJson<HandleRow | null>(handleKey(ref.handle), null);
    if (!row || row.sessionId !== sessionId || row.userId !== userId) throw new RefError('That destination has expired. Open Go live and add it again.');
    return {
      url: open(row.sealed), platform: row.platform, delaySec: clampDelay(row.delaySec),
      backupUrl: row.backupSealed ? open(row.backupSealed) : null, backupMode: backupModeOf(row.backupMode),
    };
  }
  const setup = await setupFor(cache, userId, ref.setupId);
  const dest = setup ? findDest(setup, ref.destinationId) : undefined;
  if (!dest) throw new RefError('That destination is not in a setup you can use any more.');
  if (dest.accountId) throw new RefError('A signed-in destination is set up on the platform when you go live. Go live again to add it.');
  const full = streamTargets([{ url: dest.rtmpUrl, streamKey: open(dest.keyCipher) }]);
  if (!full) throw new RefError('Each destination needs an rtmp, rtmps or srt address on the internet (up to 10).');
  const backupMode = backupModeOf(dest.backupMode);
  return {
    url: full[0], platform: dest.platform, ...(dest.preset ? { preset: dest.preset } : {}),
    delaySec: clampDelay(dest.delaySec), backupMode, backupUrl: backupMode === 'off' ? null : youtubeBackupOf(full[0]),
  };
}

class RefError extends Error {}

/**
 * The push addresses for these references, for `userId` streaming
 * `sessionId`, or a plain reason the first one cannot be used.
 */
export async function resolveTargets(userId: string, sessionId: string, refs: TargetRef[]): Promise<Resolved[] | string> {
  const cache: SetupCache = new Map();
  const out: Resolved[] = [];
  try {
    for (const ref of refs) out.push({ ref: refKey(ref), ...(await resolveOne(ref, userId, sessionId, cache)) });
  } catch (error) {
    if (error instanceof RefError) return error.message;
    throw error;
  }
  return out;
}

/** The addresses one remembered reference pushes to (one, or a JSON list: a relay, or main + backup). */
function urlsOf(sealed: string): string[] {
  const v = open(sealed);
  if (!v.startsWith('[')) return [v];
  const list = JSON.parse(v) as unknown;
  return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
}

/** Note which reference pushes to which addresses on this egress (sealed, expires with the day). */
export async function rememberTargets(egressId: string, list: Array<{ ref: string; urls: string[] }>): Promise<void> {
  const rows = list.filter((r) => r.urls.length);
  if (!rows.length) return;
  await updateJson<Record<string, string>, void>(egressKey(egressId), EGRESS_TTL_S, {}, (cur) => ({
    next: { ...cur, ...Object.fromEntries(rows.map((r) => [r.ref, seal(JSON.stringify(r.urls))])) },
    result: undefined,
  }));
}

export async function forgetTargets(egressId: string, refs: string[]): Promise<void> {
  if (!refs.length) return;
  await updateJson<Record<string, string>, void>(egressKey(egressId), EGRESS_TTL_S, {}, (cur) => {
    const next = { ...cur };
    refs.forEach((r) => { delete next[r]; });
    return { next: Object.keys(next).length ? next : null, result: undefined };
  });
}

/**
 * The addresses to take off an egress: the ones it was given for these
 * references, else (an egress started before this was kept) resolved again.
 */
export async function targetsOnEgress(egressId: string, userId: string, sessionId: string, refs: TargetRef[]): Promise<Resolved[] | string> {
  const known = await readJson<Record<string, string>>(egressKey(egressId), {});
  const out: Resolved[] = [];
  const rest: TargetRef[] = [];
  for (const ref of refs) {
    const k = refKey(ref);
    if (known[k]) { const urls = urlsOf(known[k]); out.push({ ref: k, url: urls[0] ?? '', egressUrls: urls }); }
    else rest.push(ref);
  }
  if (!rest.length) return out;
  const more = await resolveTargets(userId, sessionId, rest);
  return typeof more === 'string' ? more : [...out, ...more];
}

/** A destination restarted on a new egress (stream health "Retry") keeps its reference there. */
export async function carryTarget(fromEgressId: string, toEgressId: string, url: string): Promise<void> {
  const known = await readJson<Record<string, string>>(egressKey(fromEgressId), {});
  const hit = Object.entries(known).find(([, sealed]) => urlsOf(sealed).includes(url));
  if (hit) await rememberTargets(toEgressId, [{ ref: hit[0], urls: [url] }]);
}
