import { spawn } from 'child_process';
import { mkdtemp, rm, stat } from 'fs/promises';
import os from 'os';
import path from 'path';
import { env } from '../config/env';
import { deleteObject, getFile, listKeys, putFile } from './r2Service';
import { logger } from '../utils/logger';

/**
 * Database backups to the storage bucket: a compressed mongodump archive per
 * run under backups/mongo/, kept for BACKUP_KEEP_DAYS (default 30). Managed
 * MongoDB (Atlas) also keeps its own continuous backups; this is the copy we
 * control and can restore anywhere. Needs the MongoDB database tools
 * (mongodump, mongorestore) on the machine that runs it.
 */

const PREFIX = 'backups/mongo/';

function run(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d: Buffer) => { err = (err + d.toString()).slice(-2000); });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`${cmd} exited ${code}: ${err.trim().split('\n').pop()}`))));
  });
}

const dbName = (uri: string) => new URL(uri.replace(/^mongodb(\+srv)?:/, 'http:')).pathname.replace(/^\//, '').split('?')[0] || 'test';

export async function backupDatabase(): Promise<{ key: string; bytes: number; pruned: number }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'cue-backup-'));
  const file = path.join(dir, 'db.archive.gz');
  try {
    await run('mongodump', [`--uri=${env.MONGODB_URI}`, `--archive=${file}`, '--gzip', '--quiet']);
    const bytes = (await stat(file)).size;
    const key = `${PREFIX}${new Date().toISOString().replace(/[:.]/g, '-')}.archive.gz`;
    await putFile(key, file);
    const keep = env.BACKUP_KEEP_DAYS;
    const cutoff = Date.now() - keep * 86_400_000;
    const old = (await listKeys(PREFIX)).filter((o) => o.at.getTime() < cutoff && o.key !== key);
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
  const key = !o.key || o.key === 'latest' ? (await listKeys(PREFIX)).pop()?.key : o.key;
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
