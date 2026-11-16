/**
 * Back the database up now:   npx ts-node scripts/backup.ts
 * Restore a backup:           npx ts-node scripts/backup.ts restore <key|latest> <mongodb-uri>
 * Restoring over the live database also needs --overwrite-live.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { backupDatabase, restoreDatabase } from '../src/services/backup';

(async () => {
  const [cmd, key, uri] = process.argv.slice(2);
  if (cmd === 'restore') {
    if (!uri) throw new Error('Usage: restore <key|latest> <mongodb-uri> [--overwrite-live]');
    const r = await restoreDatabase({ key, toUri: uri, overwriteLive: process.argv.includes('--overwrite-live') });
    process.stdout.write(`Restored ${r.key} into ${r.database}\n`);
  } else {
    const r = await backupDatabase();
    process.stdout.write(`Backed up to ${r.key} (${Math.round(r.bytes / 1024)} KB), pruned ${r.pruned}\n`);
  }
  await mongoose.disconnect();
  process.exit(0);
})().catch((e: Error) => { process.stderr.write(`${e.message}\n`); process.exit(1); });
