import mongoose from 'mongoose';
import Setup, { type ISetup, type ISetupDestination } from '../../models/Setup';
import { findSessionRole } from '../sessionAccess';
import { canOnDoc } from '../workspaceAccess';
import { streamTargets } from '../../utils/streamUrl';
import { mintHandle, type HandleExtra } from '../liveTargets';
import { clampDelay } from '../../utils/streamDelay';
import { backupModeOf, youtubeBackupOf } from '../../utils/streamHealth/backup';
import { liveDeps, liveMeta, prepareDestination, type LiveDeps, type PrepareResult } from './liveConnect';

/**
 * The session side of going live by signing in: which signed-in
 * destinations the host asked for (POST /api/social/live/prepare, from the
 * Go live dialog), and the same for a producer going live with the host's
 * setup on the server (services/hostSetups.ts).
 */

const MAX_ITEMS = 10;

/**
 * What the host's browser gets per destination: a handle naming the prepared
 * address on the server (services/liveTargets.ts), never the address or key.
 */
export type HostPrepareResult =
  | { destinationId: string; ok: true; handle: string; watchUrl?: string; note?: string }
  | Extract<PrepareResult, { ok: false }>;

export interface PrepareReply { status: number; message?: string; results?: HostPrepareResult[] }

/** The prepared address kept on the server under a handle for this session and caller. */
async function asHandle(r: PrepareResult, sessionId: string, userId: string, dest: ISetupDestination): Promise<HostPrepareResult> {
  if (!r.ok) return r;
  const full = streamTargets([{ url: r.url, streamKey: r.streamKey }]);
  if (!full) return { destinationId: r.destinationId, ok: false, message: 'The platform gave an address Cue cannot stream to. Try again, or use a stream key.' };
  const handle = await mintHandle(sessionId, userId, full[0], dest.platform, deliveryExtra(dest, full[0], r.backupServer));
  return { destinationId: r.destinationId, ok: true, handle, ...(r.watchUrl ? { watchUrl: r.watchUrl } : {}), ...(r.note ? { note: r.note } : {}) };
}

/** The setup destination's delay and backup choice, with the backup server the platform named (YouTube). */
export function deliveryExtra(dest: ISetupDestination, fullUrl: string, backupServer?: string): HandleExtra {
  const backupMode = backupModeOf(dest.backupMode);
  return { delaySec: clampDelay(dest.delaySec), backupMode, backupUrl: backupMode === 'off' ? null : youtubeBackupOf(fullUrl, backupServer) };
}

interface Item { setupId: string; destinationId: string }

function items(raw: unknown): Item[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_ITEMS) return null;
  const out: Item[] = [];
  for (const x of raw) {
    const r = x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
    if (typeof r.setupId !== 'string' || typeof r.destinationId !== 'string') return null;
    if (!mongoose.Types.ObjectId.isValid(r.setupId) || !mongoose.Types.ObjectId.isValid(r.destinationId)) return null;
    out.push({ setupId: r.setupId, destinationId: r.destinationId });
  }
  return out;
}

const findDest = (setup: ISetup, id: string): ISetupDestination | undefined => setup.destinations.find((d) => String((d as ISetupDestination & { _id: unknown })._id) === id);

/**
 * The host asks for the ingest of signed-in destinations, just before going
 * live. The address and key stay on the server; the reply names them by handle.
 */
export async function prepareForSession(userId: string, body: unknown, deps: LiveDeps = liveDeps()): Promise<PrepareReply> {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const list = items(b.items);
  if (!list) return { status: 400, message: 'Say which signed-in destinations to go live on (up to 10).' };
  const access = await findSessionRole(String(b.sessionId ?? ''), userId);
  if (!access || access.role !== 'host') return { status: 403, message: 'Only the host can go live from here.' };
  if (access.session.kind === 'meeting') return { status: 409, message: 'A meeting is not streamed or recorded' };
  const meta = liveMeta(b, access.session.name);
  const setups = new Map<string, ISetup | null>();
  const results: HostPrepareResult[] = [];
  const sessionId = String(access.session._id);
  for (const it of list) {
    if (!setups.has(it.setupId)) {
      const s = await Setup.findById(it.setupId);
      setups.set(it.setupId, s && (await canOnDoc(userId, s, 'edit')) ? s : null);
    }
    const setup = setups.get(it.setupId);
    const dest = setup ? findDest(setup, it.destinationId) : undefined;
    if (!setup || !dest) { results.push({ destinationId: it.destinationId, ok: false, message: 'That destination is not in your setup any more.' }); continue; }
    // The caller's own rights on the account are checked: the handle is theirs to stream with.
    const r = await prepareDestination({ setup, sessionId, userId, rightsOf: userId, meta }, dest, deps);
    results.push(await asHandle(r, sessionId, userId, dest));
  }
  return { status: 200, results };
}

/**
 * A producer (or the host) going live with the host's saved setup on the
 * server: its signed-in destinations, prepared with the setup owner's rights.
 * The address and key never leave the server on this path.
 */
export async function prepareSetupDestinations(setup: ISetup, sessionId: string, userId: string, title: string, deps: LiveDeps = liveDeps()): Promise<Map<string, PrepareResult>> {
  const meta = liveMeta({}, title);
  const out = new Map<string, PrepareResult>();
  for (const d of setup.destinations) {
    if (!d.accountId) continue;
    const r = await prepareDestination({ setup, sessionId, userId, rightsOf: String(setup.userId), meta }, d, deps);
    out.set(r.destinationId, r);
  }
  return out;
}
