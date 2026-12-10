import { asRecord, asString, jsonOf, SocialError, type Http } from './types';
import { YT_API } from './youtubeApi';
import { liveFailure, YT_DESCRIPTION_MAX, YT_TITLE_MAX, type YtPrivacy } from './youtubeLive';

/**
 * Scheduled YouTube broadcasts (tracker stream-titles-schedule): the show
 * appears on the channel as an upcoming stream ahead of time, with its own
 * title, description, privacy and thumbnail. It is made unbound; at go-live
 * Cue binds it to the channel's reusable stream (liveConnect.ts), so the
 * upcoming page viewers waited on is the one that goes live.
 *
 * Quota (Google's quota calculator, OWNER-CONFIRM against the project's
 * console): liveBroadcasts insert/update/delete/bind 50 units each,
 * thumbnails.set 50, list 1.
 */

export const SCHEDULE_UNITS = { insert: 50, update: 50, remove: 50, thumbnail: 50 } as const;
/** Below this many units left today, the listing screen warns (about one upload plus a few listings). */
export const QUOTA_LOW_UNITS = 2000;

async function call(http: Http, url: string, init: RequestInit = {}): Promise<{ status: number; body: unknown }> {
  try {
    const res = await http(url, init);
    return { status: res.status, body: await jsonOf(res) };
  } catch {
    throw new SocialError('transient', 'YouTube did not answer. Try again in a minute.');
  }
}

const auth = (token: string, json = false): Record<string, string> => ({ authorization: `Bearer ${token}`, ...(json ? { 'content-type': 'application/json' } : {}) });
const clean = (s: string, max: number): string => s.replace(/[<>]/g, '').trim().slice(0, max);

export interface ScheduleInput { title: string; description: string; privacy: YtPrivacy; madeForKids: boolean; startAt: Date }

function body(x: ScheduleInput, id?: string): string {
  return JSON.stringify({
    ...(id ? { id } : {}),
    snippet: { title: clean(x.title, YT_TITLE_MAX) || 'Live on Cue', description: clean(x.description, YT_DESCRIPTION_MAX), scheduledStartTime: x.startAt.toISOString() },
    status: { privacyStatus: x.privacy, selfDeclaredMadeForKids: x.madeForKids },
    ...(id ? {} : { contentDetails: { enableAutoStart: true, enableAutoStop: true, enableDvr: true } }),
  });
}

/** A new upcoming broadcast (not bound to a stream yet). */
export async function insertScheduled(http: Http, token: string, x: ScheduleInput): Promise<{ broadcastId: string; watchUrl: string }> {
  const r = await call(http, `${YT_API}/liveBroadcasts?part=snippet,status,contentDetails`, { method: 'POST', headers: auth(token, true), body: body(x) });
  if (r.status !== 200) throw liveFailure(r.status, r.body);
  const broadcastId = asString(asRecord(r.body).id);
  if (!broadcastId) throw new SocialError('fatal', 'YouTube did not make the upcoming stream. Try again.');
  return { broadcastId, watchUrl: `https://www.youtube.com/watch?v=${broadcastId}` };
}

/** New words, privacy or time for an upcoming broadcast. A broadcast YouTube no longer has is 'gone'. */
export async function updateScheduled(http: Http, token: string, broadcastId: string, x: ScheduleInput): Promise<'updated' | 'gone'> {
  const r = await call(http, `${YT_API}/liveBroadcasts?part=snippet,status`, { method: 'PUT', headers: auth(token, true), body: body(x, broadcastId) });
  if (r.status === 200) return 'updated';
  if (r.status === 404) return 'gone';
  throw liveFailure(r.status, r.body);
}

/** Removes an upcoming broadcast; already gone counts as removed. */
export async function deleteScheduled(http: Http, token: string, broadcastId: string): Promise<void> {
  const r = await call(http, `${YT_API}/liveBroadcasts?id=${encodeURIComponent(broadcastId)}`, { method: 'DELETE', headers: auth(token) });
  if (r.status === 204 || r.status === 200 || r.status === 404) return;
  throw liveFailure(r.status, r.body);
}

/** The broadcast's thumbnail (JPEG or PNG, at most 2 MB). */
export async function setThumbnail(http: Http, token: string, broadcastId: string, image: Buffer, type: 'image/jpeg' | 'image/png'): Promise<void> {
  const r = await call(http, `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(broadcastId)}`, {
    method: 'POST', headers: { ...auth(token), 'content-type': type }, body: new Uint8Array(image),
  });
  if (r.status === 200) return;
  if (r.status === 403) throw new SocialError('fatal', 'YouTube did not take the thumbnail: custom thumbnails need a verified channel.', r.status, 'thumbnail');
  throw liveFailure(r.status, r.body);
}

/** Binds an upcoming broadcast to the channel's reusable stream at go-live. */
export async function bindScheduled(http: Http, token: string, broadcastId: string, streamId: string): Promise<'bound' | 'gone'> {
  const r = await call(http, `${YT_API}/liveBroadcasts/bind?part=id,contentDetails&id=${encodeURIComponent(broadcastId)}&streamId=${encodeURIComponent(streamId)}`, { method: 'POST', headers: auth(token) });
  if (r.status === 200) return 'bound';
  if (r.status === 404) return 'gone';
  throw liveFailure(r.status, r.body);
}
