import { asRecord, asString, jsonOf, SocialError, type Http } from './types';
import { HELIX, TWITCH_TITLE_MAX, twitchFailure } from './twitchApi';

/**
 * The channel's stream schedule on Twitch (tracker stream-titles-schedule):
 * one schedule segment per show (Create / Update / Delete Channel Stream
 * Schedule Segment, scope channel:manage:schedule), with the title, start,
 * length and category. Twitch segments have no description, thumbnail or
 * privacy; those fields are YouTube only. Twitch Affiliates and Partners
 * only (OWNER-CONFIRM): a refusal is said in plain words and going live
 * still works.
 */

export const TWITCH_SCHEDULE_SCOPE = 'channel:manage:schedule';

async function call(http: Http, url: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
  try {
    const res = await http(url, init);
    return { status: res.status, body: await jsonOf(res) };
  } catch {
    throw new SocialError('transient', 'Twitch did not answer. Try again in a minute.');
  }
}

const headers = (clientId: string, token: string): Record<string, string> => ({ authorization: `Bearer ${token}`, 'client-id': clientId, 'content-type': 'application/json' });

export interface SegmentInput { title: string; startAt: Date; minutes: number; categoryId?: string }

function segmentBody(x: SegmentInput, withTimezone: boolean): string {
  return JSON.stringify({
    start_time: x.startAt.toISOString(),
    ...(withTimezone ? { timezone: 'UTC', is_recurring: false } : {}),
    duration: String(Math.min(1380, Math.max(30, Math.round(x.minutes)))),
    title: x.title.trim().slice(0, TWITCH_TITLE_MAX),
    ...(x.categoryId ? { category_id: x.categoryId } : {}),
  });
}

function scheduleFailure(status: number, body: unknown): SocialError {
  if (status === 401 && /scope/i.test(asString(asRecord(body).message))) {
    return new SocialError('reconnect', 'Cue needs permission to edit your Twitch schedule. Reconnect Twitch and allow it.', status, 'missing-scope');
  }
  if (status === 403) return new SocialError('fatal', 'Twitch only lets Affiliates and Partners add to their stream schedule.', status, 'not-affiliate');
  return twitchFailure(status, body, 'Twitch did not take the schedule.');
}

export async function createSegment(http: Http, clientId: string, token: string, broadcasterId: string, x: SegmentInput): Promise<string> {
  const r = await call(http, `${HELIX}/schedule/segment?broadcaster_id=${encodeURIComponent(broadcasterId)}`, { method: 'POST', headers: headers(clientId, token), body: segmentBody(x, true) });
  if (r.status !== 200) throw scheduleFailure(r.status, r.body);
  const segments = asRecord(asRecord(r.body).data).segments;
  const id = asString(asRecord(Array.isArray(segments) ? segments[0] : undefined).id);
  if (!id) throw new SocialError('fatal', 'Twitch did not add the stream to the schedule. Try again.');
  return id;
}

export async function updateSegment(http: Http, clientId: string, token: string, broadcasterId: string, segmentId: string, x: SegmentInput): Promise<'updated' | 'gone'> {
  const r = await call(http, `${HELIX}/schedule/segment?broadcaster_id=${encodeURIComponent(broadcasterId)}&id=${encodeURIComponent(segmentId)}`, { method: 'PATCH', headers: headers(clientId, token), body: segmentBody(x, false) });
  if (r.status === 200) return 'updated';
  if (r.status === 404) return 'gone';
  throw scheduleFailure(r.status, r.body);
}

export async function deleteSegment(http: Http, clientId: string, token: string, broadcasterId: string, segmentId: string): Promise<void> {
  const r = await call(http, `${HELIX}/schedule/segment?broadcaster_id=${encodeURIComponent(broadcasterId)}&id=${encodeURIComponent(segmentId)}`, { method: 'DELETE', headers: headers(clientId, token) });
  if (r.status === 204 || r.status === 200 || r.status === 404) return;
  throw scheduleFailure(r.status, r.body);
}
