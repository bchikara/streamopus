import { guard } from './fakeTokens';
import { onReset, reply, type Req } from './fakeState';

/**
 * Fake public channel numbers and channel analytics (SOCIAL_STUB only):
 * - channels.list by `id` (comma list) or `forHandle`: any well-formed id is
 *   a channel, except ids containing "Missing" (none) and "Hidden" (no
 *   subscriber count). Each read of a channel grows its numbers, so a few
 *   daily reads draw a trend.
 * - playlistItems.list of an uploads playlist (UU...): 10 uploads, 4 days apart.
 * - videos.list part=statistics for those uploads (ids start "stubv").
 * - youtubeanalytics reports: ageGroup x gender, country, deviceType; the
 *   per-video report answers with no rows (results zero-fill it).
 * `ownChannel` is the stub's signed-in channel (fakeYoutubeTiktok.ts).
 */

const reads = new Map<string, number>();
onReset(() => reads.clear());

function hash(s: string): number {
  let h = 7;
  for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h;
}

const ID_RE = /^UC[A-Za-z0-9_-]{20,30}$/;

function handleToId(handle: string): string {
  const core = handle.replace(/^@/, '').replace(/[^A-Za-z0-9_-]/g, 'x');
  return `UC${(core + 'h'.repeat(22)).slice(0, 22)}`;
}

function channelItem(id: string, own: { id: string; title: string; handle: string }): Record<string, unknown> {
  const n = (reads.get(id) ?? 0) + 1;
  reads.set(id, n);
  const base = (hash(id) % 90_000) + 10_000;
  const isOwn = id === own.id;
  return {
    kind: 'youtube#channel', id,
    snippet: { title: isOwn ? own.title : `Stub channel ${id.slice(2, 8)}`, customUrl: isOwn ? own.handle : `@stub${id.slice(2, 8).toLowerCase()}` },
    statistics: {
      viewCount: String(base * 25 + n * 5000), videoCount: String(40 + n),
      ...(id.includes('Hidden') ? { hiddenSubscriberCount: true } : { subscriberCount: String(base + n * 150), hiddenSubscriberCount: false }),
    },
    contentDetails: { relatedPlaylists: { uploads: `UU${id.slice(2)}` } },
  };
}

function channels(req: Req, own: { id: string; title: string; handle: string }): Response | null {
  const q = req.url.searchParams;
  const handle = q.get('forHandle');
  const ids = handle ? [handleToId(handle)] : (q.get('id') ?? '').split(',').filter(Boolean);
  if (!ids.length) return null;
  const items = ids.filter((id) => ID_RE.test(id) && !id.includes('Missing')).slice(0, 50).map((id) => channelItem(id, own));
  return reply(200, { kind: 'youtube#channelListResponse', items });
}

function playlistItems(req: Req): Response {
  const pl = req.url.searchParams.get('playlistId') ?? '';
  if (!pl.startsWith('UU')) return reply(404, { error: { code: 404, message: 'Playlist not found.', errors: [{ reason: 'playlistNotFound' }] } });
  const tag = hash(pl).toString(36).slice(0, 6);
  const items = Array.from({ length: 10 }, (_, k) => ({ contentDetails: { videoId: `stubv${tag}${k}`, videoPublishedAt: new Date(Date.now() - k * 4 * 86_400_000).toISOString() } }));
  return reply(200, { kind: 'youtube#playlistItemListResponse', items });
}

function uploadStats(req: Req): Response | null {
  const ids = (req.url.searchParams.get('id') ?? '').split(',').filter(Boolean);
  if (!ids.length || !ids.every((id) => id.startsWith('stubv')) || !(req.url.searchParams.get('part') ?? '').includes('statistics')) return null;
  const items = ids.map((id) => {
    const n = (reads.get(id) ?? 0) + 1;
    reads.set(id, n);
    return { id, statistics: { viewCount: String(1000 + (hash(id) % 4000) + n * 60), likeCount: '10', commentCount: '2' } };
  });
  return reply(200, { kind: 'youtube#videoListResponse', items });
}

/** Channel numbers on www.googleapis.com; null = not ours, the publishing fake answers. */
export function youtubeData(req: Req, own: { id: string; title: string; handle: string }): Response | null {
  if (req.method !== 'GET') return null;
  if (req.path === '/youtube/v3/channels') return channels(req, own);
  if (req.path === '/youtube/v3/playlistItems') return playlistItems(req);
  if (req.path === '/youtube/v3/videos') return uploadStats(req);
  return null;
}

const AGE = [['age13-17', 4], ['age18-24', 26], ['age25-34', 38], ['age35-44', 18], ['age45-54', 9], ['age55-64', 5]] as const;
const COUNTRY = [['US', 4200], ['IN', 1800], ['GB', 900], ['DE', 600], ['CA', 500], ['BR', 300]] as const;
const DEVICE = [['MOBILE', 5100], ['DESKTOP', 2400], ['TV', 600], ['TABLET', 200]] as const;

/** youtubeanalytics.googleapis.com/v2/reports */
export function youtubeAnalyticsApi(req: Req): Response {
  const denied = guard('youtube', req);
  if (denied) return denied;
  const dims = req.url.searchParams.get('dimensions') ?? '';
  const metric = req.url.searchParams.get('metrics') ?? '';
  const heads = (names: string[]) => names.map((name) => ({ name }));
  if (dims === 'ageGroup,gender') {
    const rows = AGE.flatMap(([age, pct]) => [[age, 'male', pct * 0.58], [age, 'female', pct * 0.4], [age, 'user_specified', pct * 0.02]]);
    return reply(200, { columnHeaders: heads(['ageGroup', 'gender', 'viewerPercentage']), rows });
  }
  if (dims === 'country') return reply(200, { columnHeaders: heads(['country', 'views']), rows: COUNTRY.map(([k, v]) => [k, v]) });
  if (dims === 'deviceType') return reply(200, { columnHeaders: heads(['deviceType', 'views']), rows: DEVICE.map(([k, v]) => [k, v]) });
  return reply(200, { columnHeaders: heads([dims || 'video', ...metric.split(',')]), rows: [] });
}
