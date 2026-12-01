import { asRecord, asString, jsonOf, SocialError, type Http, type PlatformProfile } from './types';

/**
 * Twitch Helix over plain REST, for going live by signing in: who the
 * channel is (Get Users), its stream key (Get Stream Key, scope
 * channel:read:stream_key), title and category (Modify Channel Information,
 * channel:manage:broadcast) and category search. Twitch has no "create a
 * broadcast" step: the channel goes live when the stream arrives at its
 * ingest. Every refusal becomes a SocialError in plain words.
 */

export const HELIX = 'https://api.twitch.tv/helix';
/** Twitch's own ingest: its servers route to the nearest one. */
export const TWITCH_INGEST = 'rtmp://live.twitch.tv/app';
export const TWITCH_TITLE_MAX = 140;

export function twitchFailure(status: number, body: unknown, what = 'Twitch refused.'): SocialError {
  const said = asString(asRecord(body).message);
  if (status === 401 && /scope/i.test(said)) {
    return new SocialError('reconnect', 'Cue needs permission to read your stream key and set your title on Twitch. Reconnect Twitch and allow it.', status, 'missing-scope');
  }
  if (status === 401) return new SocialError('auth', 'Twitch asked Cue to sign in again.', status);
  if (status >= 500 || status === 429 || status === 0) return new SocialError('transient', 'Twitch did not answer. Try again in a minute.', status);
  return new SocialError('fatal', said ? `${what} ${said}` : what, status);
}

async function call(http: Http, url: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
  try {
    const res = await http(url, init);
    return { status: res.status, body: await jsonOf(res) };
  } catch {
    throw new SocialError('transient', 'Twitch did not answer. Try again in a minute.');
  }
}

const headers = (clientId: string, token: string): Record<string, string> => ({ authorization: `Bearer ${token}`, 'client-id': clientId });
const first = (body: unknown): Record<string, unknown> => {
  const data = asRecord(body).data;
  return asRecord(Array.isArray(data) ? data[0] : undefined);
};

/** The signed-in channel (Get Users with the user's token: no scope needed). */
export async function twitchUser(http: Http, clientId: string, token: string): Promise<PlatformProfile> {
  const r = await call(http, `${HELIX}/users`, { headers: headers(clientId, token) });
  if (r.status !== 200) throw twitchFailure(r.status, r.body, 'Twitch did not say who this account is.');
  const u = first(r.body);
  if (!asString(u.id)) throw new SocialError('fatal', 'Twitch did not say who this account is. Try connecting again.');
  return { externalId: asString(u.id), name: asString(u.display_name) || asString(u.login) || 'Twitch channel', handle: asString(u.login) || undefined, avatarUrl: asString(u.profile_image_url) || undefined };
}

/** The channel's stream key (one fixed key per channel). */
export async function twitchStreamKey(http: Http, clientId: string, token: string, broadcasterId: string): Promise<string> {
  const r = await call(http, `${HELIX}/streams/key?broadcaster_id=${encodeURIComponent(broadcasterId)}`, { headers: headers(clientId, token) });
  if (r.status !== 200) throw twitchFailure(r.status, r.body, 'Twitch did not hand over the stream key.');
  const key = asString(first(r.body).stream_key);
  if (!key) throw new SocialError('fatal', 'Twitch did not hand over the stream key. Check the channel can stream, then try again.');
  return key;
}

export interface ChannelInfo { title?: string; categoryId?: string }

/** Title (140 characters at most) and category. Answers 204 when it took. */
export async function twitchSetChannel(http: Http, clientId: string, token: string, broadcasterId: string, info: ChannelInfo): Promise<void> {
  const body: Record<string, string> = {};
  if (info.title?.trim()) body.title = info.title.trim().slice(0, TWITCH_TITLE_MAX);
  if (info.categoryId) body.game_id = info.categoryId;
  if (!Object.keys(body).length) return;
  const r = await call(http, `${HELIX}/channels?broadcaster_id=${encodeURIComponent(broadcasterId)}`, {
    method: 'PATCH', headers: { ...headers(clientId, token), 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  if (r.status !== 204 && r.status !== 200) throw twitchFailure(r.status, r.body, 'Twitch did not take the title or category.');
}

export interface TwitchCategory { id: string; name: string }

/** Categories (games) matching the words, for the category picker. */
export async function twitchCategories(http: Http, clientId: string, token: string, query: string): Promise<TwitchCategory[]> {
  const q = query.trim().slice(0, 100);
  if (!q) return [];
  const r = await call(http, `${HELIX}/search/categories?first=10&query=${encodeURIComponent(q)}`, { headers: headers(clientId, token) });
  if (r.status !== 200) throw twitchFailure(r.status, r.body, 'Twitch did not answer the search.');
  const data = asRecord(r.body).data;
  return (Array.isArray(data) ? data : []).map((x) => asRecord(x)).filter((x) => asString(x.id)).map((x) => ({ id: asString(x.id), name: asString(x.name) }));
}
