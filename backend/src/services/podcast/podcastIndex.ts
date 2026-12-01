import { createHash } from 'crypto';
import { env } from '../../config/env';

/**
 * Podcast Index "add by feed URL" (api.podcastindex.org, docs at
 * podcastindex-org.github.io/docs-api, "Add" > "byfeedurl"). The only
 * directory with an open API for adding a feed. Off until the owner sets
 * PODCASTINDEX_KEY and PODCASTINDEX_SECRET (free at api.podcastindex.org,
 * the key must have write rights): `podcastIndexAvailable()` is false and the
 * route answers 503 'not-set-up'; the tab links to podcastindex.org/add.
 *
 * Auth: X-Auth-Key, X-Auth-Date (unix seconds), Authorization =
 * sha1(key + secret + date) in hex, and a User-Agent naming the app.
 * OWNER-CONFIRM: the answer shape below (status "true", feedId, existed)
 * is from the docs, not seen from a live key yet.
 */

export const PODCASTINDEX_ADD_URL = 'https://api.podcastindex.org/api/1.0/add/byfeedurl';
const USER_AGENT = 'Cue/1.0 (podcast hosting)';
const TIMEOUT_MS = 10_000;

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export interface PodcastIndexKeys { key: string; secret: string }

export const podcastIndexKeys = (): PodcastIndexKeys | null =>
  env.PODCASTINDEX_KEY && env.PODCASTINDEX_SECRET ? { key: env.PODCASTINDEX_KEY, secret: env.PODCASTINDEX_SECRET } : null;
export const podcastIndexAvailable = (): boolean => podcastIndexKeys() !== null;

/** The four headers Podcast Index checks on every call. */
export function podcastIndexHeaders(keys: PodcastIndexKeys, now: Date): Record<string, string> {
  const date = String(Math.floor(now.getTime() / 1000));
  return {
    'User-Agent': USER_AGENT,
    'X-Auth-Key': keys.key,
    'X-Auth-Date': date,
    Authorization: createHash('sha1').update(keys.key + keys.secret + date).digest('hex'),
  };
}

export type AddResult =
  | { ok: true; feedId?: number; existed: boolean; url?: string }
  | { ok: false; message: string };

function readAnswer(body: unknown): AddResult {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const ok = b.status === true || b.status === 'true';
  if (!ok) return { ok: false, message: typeof b.description === 'string' && b.description ? `Podcast Index said: ${b.description}` : 'Podcast Index did not take the feed.' };
  const feedId = typeof b.feedId === 'number' && Number.isInteger(b.feedId) && b.feedId > 0 ? b.feedId : undefined;
  return { ok: true, existed: b.existed === true || b.existed === 'true', ...(feedId ? { feedId, url: `https://podcastindex.org/podcast/${feedId}` } : {}) };
}

/** Adds the feed to Podcast Index. `fetchImpl` is injected so checks never reach the network. */
export async function addByFeedUrl(feedUrl: string, keys: PodcastIndexKeys, fetchImpl: FetchLike, now = new Date()): Promise<AddResult> {
  if (!/^https:\/\//.test(feedUrl)) return { ok: false, message: 'Podcast Index needs the feed on a public https address.' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${PODCASTINDEX_ADD_URL}?url=${encodeURIComponent(feedUrl)}`, { method: 'POST', headers: podcastIndexHeaders(keys, now), signal: controller.signal });
    if (res.status === 401 || res.status === 403) return { ok: false, message: 'Podcast Index refused the key. Check PODCASTINDEX_KEY and PODCASTINDEX_SECRET, and that the key may add feeds.' };
    if (!res.ok) return { ok: false, message: `Podcast Index answered ${res.status}. Try again later.` };
    return readAnswer(await res.json().catch(() => null));
  } catch {
    return { ok: false, message: 'Podcast Index did not answer. Try again later.' };
  } finally {
    clearTimeout(timer);
  }
}
