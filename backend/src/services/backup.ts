import { spawn } from 'child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'fs/promises';
import mongoose from 'mongoose';
import os from 'os';
import path from 'path';
import { env } from '../config/env';
import { deleteObject, getFile, listKeys, putFile } from './r2Service';
import { logger } from '../utils/logger';
import { compareCounts, leftOutCollections, type CollectionCount } from './backupPolicy';

/**
 * Database backups to the storage bucket: a compressed mongodump archive per
 * run under backups/mongo/, kept for BACKUP_KEEP_DAYS (default 30). Managed
 * MongoDB (Atlas) also keeps its own continuous backups; this is the copy we
 * control and can restore anywhere. Needs the MongoDB database tools
 * (mongodump, mongorestore) on the machine that runs it. Which collections
 * are kept and which are left out (rebuildable caches, sign-ins, short-lived
 * links) is decided in ./backupPolicy.ts; media lives in R2, not here.
 */

const PREFIX = 'backups/mongo/';
const ARCHIVE = '.archive.gz';
const COUNTS = '.counts.json';

/** Backup archives (not their count files), oldest first. */
const archives = async () => (await listKeys(PREFIX)).filter((o) => o.key.endsWith(ARCHIVE));

/** Records per collection in a database on this server, for the restore check (left-out collections skipped). */
async function collectionCounts(database?: string): Promise<Record<string, number>> {
  const skip = new Set(leftOutCollections());
  const db = database ? mongoose.connection.useDb(database, { useCache: false }).db : mongoose.connection.db;
  if (!db) throw new Error('Not connected to the database');
  const out: Record<string, number> = {};
  for (const c of await db.listCollections({}, { nameOnly: true }).toArray()) {
    if (c.name.startsWith('system.') || skip.has(c.name)) continue;
    out[c.name] = await db.collection(c.name).countDocuments();
  }
  return out;
}

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-2000); });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}: ${err.trim().split('\n').pop()}`))));
  });
}

/** The same server address with another database name (keeps any ?options). */
export function withDatabase(uri: string, database: string): string {
  const m = /^(mongodb(?:\+srv)?:\/\/[^/?]+)(\/[^?]*)?(\?.*)?$/.exec(uri);
  if (!m) throw new Error('Unrecognised MongoDB address');
  return `${m[1]}/${database}${m[3] ?? ''}`;
}

const dbName = (uri: string) => new URL(uri.replace(/^mongodb(\+srv)?:/, 'http:')).pathname.replace(/^\//, '').split('?')[0] || 'test';

/** mongodump's arguments: the database named (needed with --excludeCollection) and every left-out collection excluded. */
export function dumpArgs(uri: string, file: string): string[] {
  return [`--uri=${uri}`, `--db=${dbName(uri)}`, ...leftOutCollections().map((c) => `--excludeCollection=${c}`), `--archive=${file}`, '--gzip', '--quiet'];
}

export async function backupDatabase(): Promise<{ key: string; bytes: number; pruned: number }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cue-backup-'));
  const file = path.join(dir, 'db.archive.gz');
  try {
    await run('mongodump', dumpArgs(env.MONGODB_URI, file));
    const bytes = (await stat(file)).size;
    // Counted right after the dump, so the weekly restore check has something to compare with.
    const counts = await collectionCounts().catch((e: Error) => { logger.warn('Backup saved without record counts; the restore check will only see that it restores', { error: e.message }); return null; });
    const key = `${PREFIX}${new Date().toISOString().replace(/[:.]/g, '-')}${ARCHIVE}`;
    await putFile(key, file);
    if (counts) {
      const countsFile = path.join(dir, 'counts.json');
      await writeFile(countsFile, JSON.stringify({ at: new Date().toISOString(), counts }));
      await putFile(`${key}${COUNTS}`, countsFile, 'application/json');
    }
    const keep = env.BACKUP_KEEP_DAYS;
    const cutoff = Date.now() - keep * 86_400_000;
    const old = (await listKeys(PREFIX)).filter((o) => o.at.getTime() < cutoff && !o.key.startsWith(key));
    for (const o of old) await deleteObject(o.key);
    logger.info('Database backed up', { key, bytes, pruned: old.length });
    return { key, bytes, pruned: old.length };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Restore a backup (a key, or "latest") into a database. Restoring into the
 * live database needs overwriteLive, so a test restore can never clobber it.
 */
export async function restoreDatabase(o: { key?: string; toUri: string; overwriteLive?: boolean }): Promise<{ key: string; database: string }> {
  const target = dbName(o.toUri);
  if (dbName(env.MONGODB_URI) === target && new URL(o.toUri.replace(/^mongodb(\+srv)?:/, 'http:')).host === new URL(env.MONGODB_URI.replace(/^mongodb(\+srv)?:/, 'http:')).host && !o.overwriteLive) {
    throw new Error(`Refusing to restore over the live database "${target}". Restore into another database, or pass overwriteLive.`);
  }
  const key = !o.key || o.key === 'latest' ? (await archives()).pop()?.key : o.key;
  if (!key) throw new Error('No backups found');
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cue-restore-'));
  const file = path.join(dir, 'db.archive.gz');
  try {
    await getFile(key, file);
    const source = dbName(env.MONGODB_URI);
    // Connect at the server, not the database: with a database in the address mongorestore only
    // takes that database's records from the archive, so the copy from the source would be skipped.
    const serverUri = o.toUri.replace(/^(mongodb(?:\+srv)?:\/\/[^/?]+)\/[^?]*/, '$1/');
    await run('mongorestore', [`--uri=${serverUri}`, `--archive=${file}`, '--gzip', '--drop', '--quiet', `--nsFrom=${source}.*`, `--nsTo=${target}.*`]);
    logger.info('Database restored', { key, database: target });
    return { key, database: target };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export interface BackupCheck {
  ok: boolean;
  at: string;
  key?: string;
  ageHours?: number;
  collections?: number;
  records?: number;
  /** Records per collection at backup and after the restore. */
  table?: CollectionCount[];
  problems: string[];
}

const CHECK_KEY = 'backup:last-check';
/** A backup older than this means the daily job has stopped. */
const MAX_AGE_HOURS = 26;

/**
 * The restore drill, run weekly: a backup only counts once it has been
 * restored. Restores the newest backup into a scratch database on the same
 * server, compares each collection's count with the counts taken when the
 * backup was made, checks the backup is recent, then drops the scratch copy.
 * The result is kept in Redis for /health; a failure is logged as an error
 * (Sentry when monitoring is on).
 */
export async function verifyLatestBackup(redis?: { set: (k: string, v: string) => Promise<unknown> }): Promise<BackupCheck> {
  const problems: string[] = [];
  const result: BackupCheck = { ok: false, at: new Date().toISOString(), problems };
  const scratch = `${dbName(env.MONGODB_URI)}_restore_check`;
  try {
    const latest = (await archives()).pop();
    if (!latest) throw new Error('No backups found');
    result.key = latest.key;
    result.ageHours = Math.round(((Date.now() - latest.at.getTime()) / 3_600_000) * 10) / 10;
    if (result.ageHours > MAX_AGE_HOURS) problems.push(`newest backup is ${result.ageHours} h old`);

    await restoreDatabase({ key: latest.key, toUri: withDatabase(env.MONGODB_URI, scratch) });
    const restored = await collectionCounts(scratch);
    result.collections = Object.keys(restored).length;
    result.records = Object.values(restored).reduce((a, b) => a + b, 0);

    const dir = await mkdtemp(path.join(os.tmpdir(), 'cue-verify-'));
    try {
      const countsFile = path.join(dir, 'counts.json');
      await getFile(`${latest.key}${COUNTS}`, countsFile);
      const { counts } = JSON.parse(await readFile(countsFile, 'utf8')) as { counts: Record<string, number> };
      const compared = compareCounts(counts, restored);
      result.table = compared.rows;
      problems.push(...compared.problems);
    } catch {
      // No count file (a backup from before they existed, or counting failed): the restore working and having data is the check.
      logger.warn('Backup has no record counts to compare with', { key: latest.key });
      if (!result.records) problems.push('restore has no records');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  } catch (error) {
    problems.push((error as Error).message);
  } finally {
    await mongoose.connection.useDb(scratch, { useCache: false }).dropDatabase().catch(() => undefined);
  }
  result.ok = problems.length === 0;
  if (result.ok) logger.info('Backup restore check passed', { key: result.key, collections: result.collections, records: result.records, ageHours: result.ageHours });
  else logger.error('Backup restore check failed', new Error(problems.join('; ')));
  await redis?.set(CHECK_KEY, JSON.stringify(result)).catch(() => undefined);
  return result;
}

/** The last restore check, for /health: ok when it passed within the last 8 days. */
export async function lastBackupCheckOk(redis: { get: (k: string) => Promise<string | null> }): Promise<boolean> {
  const raw = await redis.get(CHECK_KEY);
  if (!raw) return false;
  const r = JSON.parse(raw) as BackupCheck;
  return r.ok && Date.now() - new Date(r.at).getTime() < 8 * 86_400_000;
}
