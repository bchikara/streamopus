import { YT_API, youtubeFailure } from '../youtubeApi';
import { asRecord, asString, jsonOf, SocialError, type Http } from '../types';
import type { ChannelRef } from '../../../utils/competitorRules';

/**
 * Public channel numbers over the YouTube Data API v3 (plain REST): every
 * request goes to Google's fixed address, user input only ever as a query
 * value through URLSearchParams (ids checked against CHANNEL_ID_RE, handles
 * against the handle pattern first). Units: channels.list 1, playlistItems.list
 * 1, videos.list 1 (each up to 50 ids). Auth: the workspace's connected
 * YouTube account (bearer) or the server's API key (`key=`), never both.
 */

export type YtAuth = { token: string } | { key: string };

export interface ChannelInfo {
  id: string; title: string; handle?: string;
  /** Absent when the channel hides it. */
  subscribers?: number;
  videos: number; views: number;
  /** The uploads playlist, for the latest videos. */
  uploads?: string;
}

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) && n >= 0 ? n : undefined;
};

async function get(http: Http, path: string, params: Record<string, string>, auth: YtAuth): Promise<unknown> {
  const q = new URLSearchParams(params);
  if ('key' in auth) q.set('key', auth.key);
  const headers: Record<string, string> = 'token' in auth ? { authorization: `Bearer ${auth.token}` } : {};
  let status = 0;
  let body: unknown;
  try {
    const res = await http(`${YT_API}/${path}?${q.toString()}`, { headers });
    status = res.status;
    body = await jsonOf(res);
  } catch {
    throw new SocialError('transient', 'YouTube did not answer. Cue will try again.');
  }
  if (status !== 200) throw youtubeFailure(status, body);
  return body;
}

function channelOf(raw: unknown): ChannelInfo | null {
  const c = asRecord(raw);
  const id = asString(c.id);
  // Own channels come from the connected account; competitors were checked against CHANNEL_ID_RE before asking.
  if (!id.startsWith('UC') || id.length > 40) return null;
  const sn = asRecord(c.snippet);
  const st = asRecord(c.statistics);
  const hidden = st.hiddenSubscriberCount === true;
  const uploads = asString(asRecord(asRecord(c.contentDetails).relatedPlaylists).uploads);
  return {
    id, title: asString(sn.title).slice(0, 200), ...(asString(sn.customUrl) ? { handle: asString(sn.customUrl).slice(0, 100) } : {}),
    ...(hidden ? {} : { subscribers: num(st.subscriberCount) }), videos: num(st.videoCount) ?? 0, views: num(st.viewCount) ?? 0,
    ...(uploads ? { uploads } : {}),
  };
}

const PART = 'snippet,statistics,contentDetails';

/** One channel by id or handle (1 unit); null when YouTube has none. */
export async function findChannel(http: Http, auth: YtAuth, ref: ChannelRef): Promise<ChannelInfo | null> {
  const params: Record<string, string> = ref.kind === 'id' ? { part: PART, id: ref.id } : { part: PART, forHandle: ref.handle };
  const items = asRecord(await get(http, 'channels', params, auth)).items;
  const first = Array.isArray(items) ? channelOf(items[0]) : null;
  return first;
}

/** Up to 50 channels by id (1 unit). Ids YouTube no longer has are left out. */
export async function channelsById(http: Http, auth: YtAuth, ids: string[]): Promise<Map<string, ChannelInfo>> {
  const out = new Map<string, ChannelInfo>();
  if (!ids.length) return out;
  const items = asRecord(await get(http, 'channels', { part: PART, id: ids.slice(0, 50).join(','), maxResults: '50' }, auth)).items;
  for (const it of Array.isArray(items) ? items : []) {
    const c = channelOf(it);
    if (c) out.set(c.id, c);
  }
  return out;
}

/** The latest uploads of a channel's uploads playlist (1 unit): video ids and when each came out. */
export async function latestUploads(http: Http, auth: YtAuth, playlistId: string, max = 10): Promise<Array<{ id: string; at: number }>> {
  if (!/^UU[A-Za-z0-9_-]{10,40}$/.test(playlistId)) return [];
  let body: unknown;
  try {
    body = await get(http, 'playlistItems', { part: 'contentDetails', playlistId, maxResults: String(max) }, auth);
  } catch (error) {
    // A channel without public uploads answers 404 for its playlist: no uploads, not a failure.
    if (error instanceof SocialError && error.status === 404) return [];
    throw error;
  }
  const items = asRecord(body).items;
  return (Array.isArray(items) ? items : []).map((it) => {
    const cd = asRecord(asRecord(it).contentDetails);
    return { id: asString(cd.videoId), at: Date.parse(asString(cd.videoPublishedAt)) || 0 };
  }).filter((v) => /^[A-Za-z0-9_-]{6,40}$/.test(v.id));
}

/** View counts of up to 50 videos (1 unit). */
export async function videoViews(http: Http, auth: YtAuth, ids: string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!ids.length) return out;
  const items = asRecord(await get(http, 'videos', { part: 'statistics', id: ids.slice(0, 50).join(','), maxResults: '50' }, auth)).items;
  for (const it of Array.isArray(items) ? items : []) {
    const v = asRecord(it);
    const views = num(asRecord(v.statistics).viewCount);
    if (asString(v.id) && views !== undefined) out.set(asString(v.id), views);
  }
  return out;
}
