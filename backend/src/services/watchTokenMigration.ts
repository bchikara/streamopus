import Registrant from '../models/Registrant';
import { legacyWatchSecret, watchSecret } from '../config/secrets';
import { hashWatchToken, watchToken } from '../utils/watchToken';
import { logger } from '../utils/logger';

/**
 * Moving webinar watch links from JWT_SECRET to WATCH_TOKEN_SECRET without
 * breaking any link already in someone's inbox (security review M5).
 *
 * Links already sent were signed with JWT_SECRET and match `tokenHash`. Links
 * sent from now on are signed with WATCH_TOKEN_SECRET; for registrants made
 * before the switch, the hash of that new link goes in `tokenHashAlt`, rebuilt
 * from the stored nonce. The watch page looks a token up in either field
 * (webinarWatch.ts openByToken), so both work during the transition. New
 * registrants are made with the new secret directly. Once JWT_SECRET is rotated
 * the old links stop, which is the point of separating them.
 */

const BATCH = 500;

/** The `tokenHashAlt` a registrant should carry under the current secret, or null when none is needed. */
export function altHashFor(nonce: string, tokenHash: string, current: string): string | null {
  const next = hashWatchToken(watchToken(current, nonce));
  return next === tokenHash ? null : next;
}

/** Runs at start-up when WATCH_TOKEN_SECRET is set and differs from JWT_SECRET. Never throws. */
export async function migrateWatchTokens(): Promise<number> {
  if (!legacyWatchSecret()) return 0;
  const current = watchSecret();
  let changed = 0;
  try {
    const cursor = Registrant.find({}).select('nonce tokenHash tokenHashAlt').lean<{ _id: unknown; nonce: string; tokenHash: string; tokenHashAlt?: string }>().cursor();
    let ops: Array<{ updateOne: { filter: { _id: unknown }; update: Record<string, unknown> } }> = [];
    for await (const r of cursor) {
      const alt = altHashFor(r.nonce, r.tokenHash, current);
      if ((alt ?? undefined) === r.tokenHashAlt) continue;
      ops.push({ updateOne: { filter: { _id: r._id }, update: alt ? { $set: { tokenHashAlt: alt } } : { $unset: { tokenHashAlt: 1 } } } });
      if (ops.length >= BATCH) { await Registrant.bulkWrite(ops, { ordered: false }); changed += ops.length; ops = []; }
    }
    if (ops.length) { await Registrant.bulkWrite(ops, { ordered: false }); changed += ops.length; }
    if (changed) logger.info('Watch links moved to WATCH_TOKEN_SECRET (old links still open)', { registrants: changed });
  } catch (error) {
    logger.error('Watch link migration failed', { error: (error as Error).message });
  }
  return changed;
}
