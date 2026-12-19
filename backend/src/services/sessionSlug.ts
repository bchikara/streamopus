import { randomBytes } from 'crypto';
import Session, { ISession } from '../models/Session';
import { logger } from '../utils/logger';
import { viewingAs } from '../startup/readOnlyGuard';

/**
 * Readable studio addresses (owner, 2026-11-12): /studio/recording-nov-12
 * instead of the database id. Built from the session's name; a short suffix
 * is added only when that name is already taken. Riverside does the same
 * (riverside.fm/studio/<your-studio>). The id still works everywhere.
 */

const OBJECT_ID = /^[0-9a-f]{24}$/i;

export function slugify(name: string | undefined): string {
  const base = (name ?? '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 48).replace(/-+$/g, '');
  return base || 'studio';
}

const suffix = () => randomBytes(3).toString('hex').slice(0, 4);

/** Gives the session its address if it has none yet. Safe under races (unique index). Never throws. */
export async function ensureSlug(session: ISession): Promise<string | undefined> {
  // A staff "view as" read shows the session as it is; the address is given on the person's own next read.
  if (session.slug || viewingAs()) return session.slug;
  const base = slugify(session.name);
  for (let attempt = 0; attempt < 6; attempt++) {
    const candidate = attempt === 0 && !OBJECT_ID.test(base) ? base : `${base}-${suffix()}`;
    try {
      const res = await Session.updateOne({ _id: session._id, slug: { $exists: false } }, { $set: { slug: candidate } });
      if (res.modifiedCount === 1) { session.slug = candidate; return candidate; }
      const fresh = await Session.findById(session._id).select('slug').lean<{ slug?: string }>();
      if (fresh?.slug) { session.slug = fresh.slug; return fresh.slug; }
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) {
        logger.warn('Could not give the session an address', { sessionId: String(session._id), error: (error as Error).message });
        return undefined;
      }
    }
  }
  return undefined;
}

/** A session by its id or its address. */
export function findByIdOrSlug(ref: string) {
  return OBJECT_ID.test(ref) ? Session.findById(ref) : Session.findOne({ slug: ref.toLowerCase() });
}
