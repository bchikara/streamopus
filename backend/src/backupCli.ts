/**
 * Back the database up now:   npm run backup   (in the image: node dist/backupCli.js)
 * Restore a backup:           npm run backup -- restore <key|latest> <mongodb-uri>
 * Restoring over the live database also needs --overwrite-live.
 * Restore drill (what the weekly job does):   npm run backup -- verify
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { Redis } from 'ioredis';
import { backupDatabase, restoreDatabase, verifyLatestBackup } from './services/backup';
import { env } from './config/env';
import { redisOptions } from './config/redis';

(async () => {
  const [cmd, key, uri] = process.argv.slice(2);
  if (cmd === 'verify') {
    await mongoose.connect(env.MONGODB_URI);
    // Kept in Redis like the weekly job's result, so a manual drill also shows in /health.
    const redis = new Redis(redisOptions({ lazyConnect: true, maxRetriesPerRequest: 1 }));
    await redis.connect().catch(() => undefined);
    const r = await verifyLatestBackup(redis);
    redis.disconnect();
    // Per collection: records at backup, after the restore, and anything to know (services/backupPolicy.ts compareCounts).
    for (const row of r.table ?? []) {
      process.stdout.write(`  ${row.ok ? 'ok  ' : 'FAIL'} ${row.name.padEnd(22)} ${String(row.backup ?? '-').padStart(8)} -> ${String(row.restored ?? '-').padStart(8)}${row.note ? `  (${row.note})` : ''}\n`);
    }
    process.stdout.write(`${r.ok ? 'PASS' : 'FAIL'} ${r.key ?? ''}: ${r.collections ?? 0} collections, ${r.records ?? 0} records restored, backup ${r.ageHours ?? '?'} h old${r.problems.length ? `\n  ${r.problems.join('\n  ')}` : ''}\n`);
    await mongoose.disconnect();
    process.exit(r.ok ? 0 : 1);
  } else if (cmd === 'restore') {
    if (!uri) throw new Error('Usage: restore <key|latest> <mongodb-uri> [--overwrite-live]');
    const r = await restoreDatabase({ key, toUri: uri, overwriteLive: process.argv.includes('--overwrite-live') });
    process.stdout.write(`Restored ${r.key} into ${r.database}\n`);
  } else {
    await mongoose.connect(env.MONGODB_URI); // for the per-collection counts saved with the backup
    const r = await backupDatabase();
    process.stdout.write(`Backed up to ${r.key} (${Math.round(r.bytes / 1024)} KB), pruned ${r.pruned}\n`);
  }
  await mongoose.disconnect();
  process.exit(0);
})().catch((e: Error) => { process.stderr.write(`${e.message}\n`); process.exit(1); });
