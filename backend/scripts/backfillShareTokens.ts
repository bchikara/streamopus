/**
 * One-off backfill: give every existing Session a unique `shareToken` so its
 * Google-Meet-style join link works. New sessions get one via the model
 * default; this fills in the pre-existing ones. Idempotent — skips sessions
 * that already have a token.
 *
 * Run:  cd backend && npx ts-node scripts/backfillShareTokens.ts
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { randomBytes } from 'crypto';
import Session from '../src/models/Session';
import { logger } from '../src/utils/logger';

async function main() {
  const uri = process.env.MONGODB_URI || 'mongodb://localhost:27017/opus';
  await mongoose.connect(uri);
  logger.info('Backfill shareTokens: connected', { uri });

  const sessions = await Session.find({
    $or: [{ shareToken: { $exists: false } }, { shareToken: null }, { shareToken: '' }],
  }).select('_id name');

  logger.info(`Backfill shareTokens: ${sessions.length} session(s) missing a token`);

  let done = 0, failed = 0;
  for (const s of sessions) {
    try {
      // Retry on the rare unique-index collision.
      let token = '';
      for (let i = 0; i < 5; i++) {
        token = randomBytes(9).toString('base64url');
        const clash = await Session.exists({ shareToken: token });
        if (!clash) break;
      }
      s.shareToken = token;
      await s.save();
      done++;
    } catch (err) {
      failed++;
      logger.error('Backfill shareTokens: failed for session', { id: String(s._id), err: (err as Error).message });
    }
  }

  logger.info(`Backfill shareTokens: done=${done} failed=${failed}`);
  await mongoose.disconnect();
  process.exit(0);
}

main().catch((err) => {
  logger.error('Backfill shareTokens: fatal', { err: (err as Error).message });
  process.exit(1);
});
