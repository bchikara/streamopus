import { randomBytes } from 'node:crypto';
import { viewingAs } from '../startup/readOnlyGuard';
import { Recording } from '../models/Project';

/**
 * Public poster frames of takes (security review L6). An <img> sends no
 * sign-in header, so the picture stays public, but under a random 192-bit
 * name instead of the recording id: `/api/stream/poster/<key>`. Only
 * endpoints that already checked the caller's access to the show (owner or
 * workspace member) hand the path out, so knowing a recording id no longer
 * shows its frame. Takes from before this get their key the first time a
 * listing reads them (migration on read). The key is renewed whenever the
 * picture changes, which also lets browsers cache each one for a day.
 */

export const POSTER_KEY = /^[A-Za-z0-9_-]{32}$/;

export const newPosterKey = (): string => randomBytes(24).toString('base64url');

export const posterPath = (key: string): string => `/api/stream/poster/${key}`;

/** Merge into an update that sets a take's `thumbnail`: the old public name stops working. */
export const POSTER_RESET = { posterKey: 1 } as const;

export interface PosterRow { _id: unknown; thumbnail?: string | null; posterKey?: string | null }

/** The take's key, made now when it has a picture but no key yet. Two readers at once agree on one key. */
export async function ensurePosterKey(recordingId: string): Promise<string | null> {
  // Staff "view as" reads make no key: such a take shows without its picture until the person's own next read.
  if (viewingAs()) return null;
  const key = newPosterKey();
  const done = await Recording.updateOne(
    { _id: recordingId, thumbnail: { $type: 'string' }, posterKey: null },
    { $set: { posterKey: key } },
  );
  if (done.modifiedCount > 0) return key;
  const row = await Recording.findById(recordingId).select('posterKey thumbnail').lean<{ posterKey?: string; thumbnail?: string }>();
  return row?.thumbnail && row.posterKey ? row.posterKey : null;
}

/** The poster path of one row (select `thumbnail posterKey`), or null when it has no picture. */
export async function posterOf(row: PosterRow | null | undefined): Promise<string | null> {
  if (!row?.thumbnail) return null;
  // Older takes may show a black first frame: checked once, in the background (thumbnails/posterFrame.ts). Loaded late: it imports this file.
  if (!viewingAs()) void import('./thumbnails/posterFrame').then((m) => m.checkPoster(String(row._id))).catch(() => undefined);
  const key = row.posterKey && POSTER_KEY.test(row.posterKey) ? row.posterKey : await ensurePosterKey(String(row._id));
  return key ? posterPath(key) : null;
}

/** Poster paths by recording id, for listings. Rows without a picture are left out. */
export async function posterPaths(rows: ReadonlyArray<PosterRow>): Promise<Map<string, string>> {
  const pairs = await Promise.all(rows.map(async (r) => [String(r._id), await posterOf(r)] as const));
  const out = new Map<string, string>();
  for (const [id, path] of pairs) if (path) out.set(id, path);
  return out;
}
