import { randomUUID } from 'crypto';
import { logger } from '../../utils/logger';
import { capped, EGRESS_STOP_MS } from '../../utils/capped';

/**
 * Starting and stopping the backup copy of each person (plan.ts says why).
 * One LiveKit participant egress per person on stage, camera and mic, to
 * storage. Who has one running is kept in a ledger (the Session in
 * production, a Map in __checks__/backup-egress.check.ts), so every path that
 * ends a take stops them all, and a person is never recorded twice.
 *
 * Nothing here throws: a server without egress (local dev with no egress
 * worker, a LiveKit Cloud plan without it) logs and carries on, and the take
 * goes ahead on everyone's own recordings as before.
 */

export type BackupState = 'starting' | 'running' | 'ended';

export interface BackupEntry {
  id: string;
  userId: string;
  takeId: string;
  state: BackupState;
  egressId?: string;
  key?: string;
  /** Server ms when the egress was asked to start (LiveKit's own start time replaces it once the file is saved). */
  startedAt: number;
}

/** The slice of LiveKit's EgressClient used here (a mock in the check). */
export interface BackupEgressClient {
  startParticipantEgress(room: string, identity: string, output: unknown, opts?: unknown): Promise<{ egressId: string }>;
  stopEgress(egressId: string): Promise<unknown>;
  listEgress(opts: { egressId: string }): Promise<Array<{ status: number }>>;
}

export interface BackupLedger {
  entries(sessionId: string): Promise<BackupEntry[]>;
  /** Adds `entry` only when the person has none starting or running; false when they do (someone else won). */
  claim(sessionId: string, entry: BackupEntry): Promise<boolean>;
  update(sessionId: string, id: string, patch: Partial<BackupEntry>): Promise<void>;
  drop(sessionId: string, id: string): Promise<void>;
  /** Removes and returns every entry of the session in one step, so two stop paths never both handle one. */
  takeAll(sessionId: string): Promise<BackupEntry[]>;
}

export interface BackupDeps {
  client: () => Promise<BackupEgressClient>;
  ledger: BackupLedger;
  /** The egress output for a storage key (EncodedOutputs with an S3 upload to R2). */
  output: (key: string) => Promise<{ output: unknown; opts: unknown }>;
  now: () => number;
}

/** LiveKit EgressStatus: STARTING 0, ACTIVE 1, ENDING 2; anything else has stopped. */
export const egressRunning = (status: number | undefined): boolean => status === 0 || status === 1 || status === 2;

/** Where a person's backup file goes; under uploads/ so deleting the recording removes it (recordingPurge.ts). */
export function backupKey(sessionId: string, takeId: string, userId: string, at: number): string {
  const safe = (s: string) => s.replace(/[^\w.-]/g, '_');
  return `uploads/backup-copy/${safe(sessionId)}/${safe(takeId)}/${safe(userId)}-${at}.mp4`;
}

/** A server without egress is not asked again for a minute, so every join and stage change does not retry it. */
const UNAVAILABLE_MS = 60_000;
const unavailableUntil = new Map<string, number>();

export function egressUnavailable(sessionId: string, now: number): boolean {
  return (unavailableUntil.get(sessionId) ?? 0) > now;
}

/** The egress service itself cannot be reached (versus one person it could not record, e.g. they just left). */
export const egressDown = (message: string): boolean => /ECONNREFUSED|ENOTFOUND|fetch failed|timed? ?out|unavailable|not connected|no egress|503|failed to connect/i.test(message);

export type StartOutcome = 'started' | 'already' | 'unavailable' | 'failed';

/** Starts one person's backup unless they have one. Never throws. */
export async function startBackupFor(deps: BackupDeps, sessionId: string, takeId: string, userId: string): Promise<StartOutcome> {
  const now = deps.now();
  if (egressUnavailable(sessionId, now)) return 'unavailable';
  const entry: BackupEntry = { id: randomUUID(), userId, takeId, state: 'starting', startedAt: now };
  try {
    if (!(await deps.ledger.claim(sessionId, entry))) return 'already';
  } catch (error) {
    logger.warn('Backup copy: could not claim', { sessionId, userId, error: (error as Error).message });
    return 'failed';
  }
  const key = backupKey(sessionId, takeId, userId, now);
  try {
    const { output, opts } = await deps.output(key);
    const info = await (await deps.client()).startParticipantEgress(sessionId, userId, output, opts);
    await deps.ledger.update(sessionId, entry.id, { state: 'running', egressId: info.egressId, key, startedAt: deps.now() });
    logger.info('Backup copy started', { sessionId, takeId, userId, egressId: info.egressId });
    return 'started';
  } catch (error) {
    await deps.ledger.drop(sessionId, entry.id).catch(() => undefined);
    const message = (error as Error).message;
    // Calm: the take carries on with everyone's own recording.
    if (egressDown(message)) {
      unavailableUntil.set(sessionId, deps.now() + UNAVAILABLE_MS);
      logger.warn('Backup copy not available; the take continues without it', { sessionId, userId, error: message });
      return 'unavailable';
    }
    logger.warn('Backup copy did not start for one person', { sessionId, userId, error: message });
    return 'failed';
  }
}

/**
 * Someone joined or came back mid-take: a backup they had may have ended when
 * they dropped (LiveKit ends a participant egress when the person leaves), so
 * it is closed in the ledger and a new one started.
 */
export async function ensureBackupFor(deps: BackupDeps, sessionId: string, takeId: string, userId: string): Promise<StartOutcome> {
  try {
    const mine = (await deps.ledger.entries(sessionId)).filter((e) => e.userId === userId && e.takeId === takeId && e.state === 'running' && e.egressId);
    for (const e of mine) {
      const [info] = await (await deps.client()).listEgress({ egressId: e.egressId as string });
      if (!egressRunning(info?.status)) await deps.ledger.update(sessionId, e.id, { state: 'ended' });
    }
  } catch (error) {
    logger.warn('Backup copy: could not check a running copy', { sessionId, userId, error: (error as Error).message });
  }
  return startBackupFor(deps, sessionId, takeId, userId);
}

/** A take started: one backup per person on stage. */
export async function startBackups(deps: BackupDeps, sessionId: string, takeId: string, userIds: string[]): Promise<StartOutcome[]> {
  const out: StartOutcome[] = [];
  for (const userId of Array.from(new Set(userIds))) out.push(await startBackupFor(deps, sessionId, takeId, userId));
  return out;
}

/** The take ended: every backup of the session is stopped and returned (for the Recording). Never throws. */
export async function stopBackups(deps: BackupDeps, sessionId: string): Promise<BackupEntry[]> {
  let entries: BackupEntry[] = [];
  try {
    entries = await deps.ledger.takeAll(sessionId);
  } catch (error) {
    logger.warn('Backup copy: could not read the running copies', { sessionId, error: (error as Error).message });
    return [];
  }
  for (const e of entries) {
    const egressId = e.egressId;
    if (!egressId || e.state === 'ended') continue;
    try {
      await capped((async () => (await deps.client()).stopEgress(egressId))(), EGRESS_STOP_MS, 'Stopping a backup copy');
    } catch (error) {
      // Already ended on its own (the person left): the file is still collected.
      logger.debug('Backup copy stop: egress already ended', { egressId: e.egressId, error: (error as Error).message });
    }
  }
  return entries.filter((e) => e.egressId && e.key);
}
