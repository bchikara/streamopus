import { asNumber, asRecord, asString, jsonOf, SocialError, type Http, type PlatformProfile, type ReadRange } from './types';

/**
 * X over plain REST with the OAuth 2.0 user token (docs.x.com/x-api):
 * - who: /2/users/me (id, name, username, picture, subscription type: a paid
 *   subscriber may write longer posts);
 * - video (media upload, v2): INIT (/2/media/upload/initialize: type, size,
 *   tweet_video category) answers a media id; APPEND each chunk as
 *   multipart form data with its segment_index; FINALIZE; then STATUS
 *   (GET /2/media/upload?command=STATUS) until processing succeeded;
 * - the post: /2/tweets with the text and the media id, and for a thread
 *   each later part as a reply to the one before.
 *
 * OWNER-CONFIRM (X changes these often; check the developer portal and
 * docs.x.com before launch):
 * - Access tiers and cost: posting and media upload need a paid tier or
 *   pay-per-use credits; the free tier allows only a small number of posts
 *   a month for the whole app. A used-up allowance answers 429 or 402/403
 *   (`usage-capped`, `client-not-enrolled`), which Cue shows in plain words.
 * - Video: MP4 (H.264, AAC), up to 512 MB and 140 seconds for most accounts
 *   (longer for some paid accounts), chunks up to 5 MB.
 * - Text: 280 weighted characters (most CJK and emoji count twice, every
 *   link counts 23); 25,000 for paid subscribers.
 * - Rate limits: 429 with x-rate-limit-reset (epoch seconds); a per-user
 *   24-hour post limit with x-user-limit-24hour-reset.
 */

export const X_API = 'https://api.x.com/2';
const MB = 1024 * 1024;
export const X_LIMITS = { text: 280, longText: 25_000, maxBytes: 512 * MB, maxSec: 140, minSec: 0.5, chunk: 4 * MB } as const;

const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

function retryAtOf(res: { headers: Headers }, now: number): Date {
  const user = Number(res.headers.get('x-user-limit-24hour-reset') ?? '');
  const app = Number(res.headers.get('x-rate-limit-reset') ?? '');
  const at = Math.max(Number.isFinite(user) ? user : 0, Number.isFinite(app) ? app : 0) * 1000;
  return new Date(at > now ? at : now + 15 * 60_000);
}

/** X's errors: {title, detail, type} (v2) or {errors: [{message}]}. */
export function xFailure(res: { status: number; headers: Headers }, body: unknown, now = Date.now()): SocialError {
  const b = asRecord(body);
  const status = res.status;
  const first = asRecord(Array.isArray(b.errors) ? b.errors[0] : undefined);
  const said = asString(b.detail) || asString(first.message) || asString(b.title);
  const reason = asString(b.reason) || asString(b.title);
  if (status === 401) return new SocialError('auth', 'X asked Cue to sign in again.', status);
  if (status === 429) {
    return Object.assign(new SocialError('quota', 'X asked Cue to wait before posting again. Cue will try again when X allows it.', status, 'rate-limited'), { retryAt: retryAtOf(res, now) });
  }
  if (status === 402 || /usage-capped|client-not-enrolled|credits/i.test(reason)) {
    return new SocialError('fatal', "Cue's X API plan does not allow more posts right now. The server owner needs to check the X developer plan.", status, reason || 'plan');
  }
  if (status >= 500 || status === 0) return new SocialError('transient', 'X did not answer. Cue will try again.', status);
  if (status === 403 && /duplicate/i.test(said)) return new SocialError('fatal', 'X does not allow the same post twice. Change the text and try again.', status, 'duplicate');
  // A 403 about the sign-in or its permissions needs a reconnect; any other 403 is X refusing this post (never retried, never a reconnect).
  if (status === 403 && !/scope|oauth|permission|authenticat|client-forbidden|unsupported-authentication/i.test(`${said} ${reason}`)) {
    return new SocialError('fatal', said ? `X refused the post: ${said}` : 'X refused the post.', status, reason || 'forbidden');
  }
  if (status === 403) return new SocialError('reconnect', said ? `X refused: ${said} Reconnect the account if this keeps happening.` : 'Cue is missing permission to post for this account. Reconnect it in Settings > Publishing accounts.', status, reason);
  return new SocialError('fatal', said ? `X refused: ${said}` : 'X refused the post.', status, reason);
}

async function call(http: Http, url: string, init: RequestInit): Promise<Response> {
  try {
    return await http(url, init);
  } catch {
    throw new SocialError('transient', 'X did not answer. Cue will try again.');
  }
}

async function jsonCall(http: Http, url: string, init: RequestInit, ok: number[]): Promise<Record<string, unknown>> {
  const res = await call(http, url, init);
  const json = await jsonOf(res);
  if (!ok.includes(res.status)) throw xFailure(res, json);
  return asRecord(asRecord(json).data);
}

const PAID = new Set(['Basic', 'Premium', 'PremiumPlus']);

export async function xProfile(http: Http, token: string): Promise<PlatformProfile> {
  const d = await jsonCall(http, `${X_API}/users/me?user.fields=profile_image_url,subscription_type`, { headers: bearer(token) }, [200]);
  const id = asString(d.id);
  if (!id) throw new SocialError('fatal', 'X did not say which account this is. Try connecting again.');
  const username = asString(d.username);
  return {
    externalId: id, name: asString(d.name) || username || 'X account', handle: username ? `@${username}` : undefined,
    avatarUrl: asString(d.profile_image_url) || undefined, textLimit: PAID.has(asString(d.subscription_type)) ? X_LIMITS.longText : X_LIMITS.text,
  };
}

/** INIT: answers the media id. */
export async function initMedia(http: Http, token: string, size: number, contentType: string): Promise<string> {
  const d = await jsonCall(http, `${X_API}/media/upload/initialize`, {
    method: 'POST', headers: { ...bearer(token), 'content-type': 'application/json' },
    body: JSON.stringify({ media_type: contentType, total_bytes: size, media_category: 'tweet_video' }),
  }, [200, 201, 202]);
  const id = asString(d.id);
  if (!id) throw new SocialError('transient', 'X did not start the upload. Cue will try again.');
  return id;
}

/** Byte ranges [start, end] of each APPEND. */
export function xChunkRanges(size: number, chunk: number = X_LIMITS.chunk): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let start = 0; start < size; start += chunk) out.push([start, Math.min(size, start + chunk) - 1]);
  return out;
}

/** APPEND every chunk in order (segment_index from 0). */
export async function appendMedia(http: Http, token: string, mediaId: string, size: number, read: ReadRange, onProgress?: (sent: number) => void | Promise<void>): Promise<void> {
  const ranges = xChunkRanges(size);
  for (let i = 0; i < ranges.length; i++) {
    const [start, end] = ranges[i];
    const form = new FormData();
    form.append('segment_index', String(i));
    form.append('media', new Blob([new Uint8Array(await read(start, end))]), 'chunk');
    const res = await call(http, `${X_API}/media/upload/${encodeURIComponent(mediaId)}/append`, { method: 'POST', headers: bearer(token), body: form });
    if (res.status === 404) throw new SocialError('expired', 'The X upload ran out of time. Cue will start it again.', 404);
    if (res.status < 200 || res.status > 204) throw xFailure(res, await jsonOf(res));
    await onProgress?.(end + 1);
  }
}

export type XMediaState = { state: 'processing'; afterSec: number } | { state: 'ready' } | { state: 'failed'; message: string };

function mediaState(d: Record<string, unknown>): XMediaState {
  const info = asRecord(d.processing_info);
  const state = asString(info.state);
  if (!state || state === 'succeeded') return { state: 'ready' };
  if (state === 'failed') {
    const said = asString(asRecord(info.error).message);
    return { state: 'failed', message: said ? `X could not process the video: ${said}` : 'X could not process the video. Check it is an MP4 of 140 seconds or less.' };
  }
  return { state: 'processing', afterSec: asNumber(info.check_after_secs) || 5 };
}

/** FINALIZE: the video may still need processing (STATUS after). */
export async function finalizeMedia(http: Http, token: string, mediaId: string): Promise<XMediaState> {
  const d = await jsonCall(http, `${X_API}/media/upload/${encodeURIComponent(mediaId)}/finalize`, { method: 'POST', headers: bearer(token) }, [200, 201, 202]);
  return mediaState(d);
}

/** STATUS. */
export async function mediaStatus(http: Http, token: string, mediaId: string): Promise<XMediaState> {
  const q = new URLSearchParams({ command: 'STATUS', media_id: mediaId });
  const res = await call(http, `${X_API}/media/upload?${q.toString()}`, { headers: bearer(token) });
  const json = await jsonOf(res);
  if (res.status === 404) return { state: 'failed', message: 'X no longer has the uploaded video. Press Try again to send it once more.' };
  if (res.status !== 200) throw xFailure(res, json);
  return mediaState(asRecord(asRecord(json).data));
}

/** Posts one part; the first carries the video, later parts reply to the one before. Answers the post id. */
export async function createTweet(http: Http, token: string, p: { text: string; mediaId?: string; replyTo?: string; madeWithAi?: boolean }): Promise<string> {
  const body: Record<string, unknown> = { text: p.text };
  // made_with_ai: "Disclose that the tweet contains AI-generated media" (Create Post); only the part with the video.
  if (p.madeWithAi && p.mediaId) body.made_with_ai = true;
  if (p.mediaId) body.media = { media_ids: [p.mediaId] };
  if (p.replyTo) body.reply = { in_reply_to_tweet_id: p.replyTo };
  const d = await jsonCall(http, `${X_API}/tweets`, { method: 'POST', headers: { ...bearer(token), 'content-type': 'application/json' }, body: JSON.stringify(body) }, [200, 201]);
  const id = asString(d.id);
  if (!id) throw new SocialError('fatal', 'X did not say where the post is. Check your X profile.');
  return id;
}

export const xPostUrl = (handle: string | undefined, id: string): string => `https://x.com/${(handle ?? '').replace(/^@/, '') || 'i'}/status/${id}`;
