import { asRecord, asString, jsonOf, SocialError, type Http, type PlatformProfile } from './types';

/**
 * YouTube Data API v3 over plain REST: the connected channel, a video's
 * processing status and the custom thumbnail. The upload itself is in
 * youtubeUpload.ts. Every refusal is turned into a SocialError with plain
 * words (youtubeFailure).
 */

export const YT_API = 'https://www.googleapis.com/youtube/v3';
export const YT_UPLOAD = 'https://www.googleapis.com/upload/youtube/v3';

/** Units each call costs on Google's quota calculator (videos.insert is configured: YOUTUBE_UPLOAD_UNITS); captions.insert is 400 per track. */
export const YT_UNITS = { channels: 1, videosList: 1, thumbnail: 50, captions: 400 } as const;

const QUOTA_REASONS = new Set(['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded']);

/** Google's error reason (errors[0].reason) and message. */
export function googleReason(body: unknown): { reason: string; message: string } {
  const err = asRecord(asRecord(body).error);
  const first = asRecord(Array.isArray(err.errors) ? err.errors[0] : undefined);
  return { reason: asString(first.reason) || asString(err.status), message: asString(err.message) };
}

const PLAIN: Record<string, string> = {
  uploadLimitExceeded: 'This YouTube channel reached its upload limit for today. Try again tomorrow.',
  youtubeSignupRequired: 'This Google account has no YouTube channel yet. Create one on YouTube, then connect again.',
  forbidden: 'YouTube refused this upload for this channel.',
  invalidTitle: 'YouTube did not accept the title. Keep it under 100 characters, without < or >.',
  invalidDescription: 'YouTube did not accept the description. Keep it under 5,000 characters, without < or >.',
  invalidTags: 'YouTube did not accept the tags. Keep them under 500 characters in all.',
  invalidCategoryId: 'YouTube did not accept the category. Pick another one.',
  invalidPublishAt: 'YouTube did not accept the publish time. Pick a time in the future.',
  mediaBodyRequired: 'The video file was empty.',
  defaultLanguageNotSet: 'YouTube needs the video language set on the channel.',
};

export function youtubeFailure(status: number, body: unknown): SocialError {
  const { reason, message } = googleReason(body);
  if (status === 401) return new SocialError('auth', 'YouTube asked Cue to sign in again.', status, reason);
  if (QUOTA_REASONS.has(reason) && reason !== 'uploadLimitExceeded') {
    return new SocialError('quota', "YouTube's daily limit for Cue is used up. Cue will try again after midnight Pacific time.", status, reason);
  }
  if (status === 404 || status === 410) return new SocialError('expired', 'The upload session ended. Cue will start the upload again.', status, reason);
  if (status >= 500 || status === 429 || status === 0) return new SocialError('transient', 'YouTube did not answer. Cue will try again.', status, reason);
  return new SocialError('fatal', PLAIN[reason] ?? (message ? `YouTube refused: ${message}` : 'YouTube refused the upload.'), status, reason);
}

async function call(http: Http, url: string, init: RequestInit): Promise<{ status: number; body: unknown }> {
  try {
    const res = await http(url, init);
    return { status: res.status, body: await jsonOf(res) };
  } catch {
    throw new SocialError('transient', 'YouTube did not answer. Cue will try again.');
  }
}

const bearer = (token: string): Record<string, string> => ({ authorization: `Bearer ${token}` });

/** The channel of the signed-in Google account (channels.list mine=true, 1 unit). */
export async function youtubeChannel(http: Http, token: string): Promise<PlatformProfile> {
  const r = await call(http, `${YT_API}/channels?part=snippet&mine=true`, { headers: bearer(token) });
  if (r.status !== 200) throw youtubeFailure(r.status, r.body);
  const items = asRecord(r.body).items;
  const ch = asRecord(Array.isArray(items) ? items[0] : undefined);
  if (!asString(ch.id)) throw new SocialError('fatal', PLAIN.youtubeSignupRequired, 200, 'youtubeSignupRequired');
  const snip = asRecord(ch.snippet);
  const thumb = asRecord(asRecord(snip.thumbnails).default);
  return { externalId: asString(ch.id), name: asString(snip.title) || 'YouTube channel', handle: asString(snip.customUrl) || undefined, avatarUrl: asString(thumb.url) || undefined };
}

export type YtProcessing = { state: 'processing' } | { state: 'done'; privacy: string } | { state: 'failed'; message: string };

const REJECTED: Record<string, string> = {
  duplicate: 'YouTube rejected it as a duplicate of a video already on the channel.',
  copyright: 'YouTube rejected it for a copyright claim.',
  length: 'YouTube rejected it: it is longer than this channel may upload. Verify the channel to upload over 15 minutes.',
  inappropriate: 'YouTube rejected it as against its policies.',
  termsOfUse: 'YouTube rejected it under its terms of use.',
  uploaderAccountSuspended: 'YouTube rejected it: the channel is suspended.',
};

/** Where YouTube is with a video (videos.list part=status,processingDetails, 1 unit). */
export async function youtubeProcessing(http: Http, token: string, videoId: string): Promise<YtProcessing> {
  const r = await call(http, `${YT_API}/videos?part=status,processingDetails&id=${encodeURIComponent(videoId)}`, { headers: bearer(token) });
  if (r.status !== 200) throw youtubeFailure(r.status, r.body);
  const items = asRecord(r.body).items;
  const v = asRecord(Array.isArray(items) ? items[0] : undefined);
  if (!asString(v.id)) return { state: 'failed', message: 'The video is no longer on YouTube.' };
  const status = asRecord(v.status);
  const upload = asString(status.uploadStatus);
  const proc = asString(asRecord(v.processingDetails).processingStatus);
  if (upload === 'rejected') return { state: 'failed', message: REJECTED[asString(status.rejectionReason)] ?? 'YouTube rejected the video.' };
  if (upload === 'failed' || proc === 'failed') return { state: 'failed', message: 'YouTube could not process the video file.' };
  if (upload === 'processed' || proc === 'succeeded') return { state: 'done', privacy: asString(status.privacyStatus) };
  return { state: 'processing' };
}

/**
 * Sets the custom thumbnail (thumbnails.set, 50 units). Image up to 2 MB.
 * A channel without custom thumbnails (not verified) answers 403: that is a
 * note on the post, not a failed post.
 */
export async function setThumbnail(http: Http, token: string, videoId: string, image: Buffer, contentType: string): Promise<{ ok: true } | { ok: false; note: string }> {
  const r = await call(http, `${YT_UPLOAD}/thumbnails/set?videoId=${encodeURIComponent(videoId)}&uploadType=media`, {
    method: 'POST', headers: { ...bearer(token), 'content-type': contentType, 'content-length': String(image.length) }, body: new Uint8Array(image),
  });
  if (r.status === 200) return { ok: true };
  const f = youtubeFailure(r.status, r.body);
  if (f.kind === 'quota' || f.kind === 'transient' || f.kind === 'auth') throw f;
  return { ok: false, note: r.status === 403 ? 'The thumbnail was not set: the channel needs to be verified on YouTube to use custom thumbnails.' : `The thumbnail was not set. ${f.message}` };
}

/** YouTube's caption language tag for a Cue code: Chinese names its script; everything else is the same BCP-47 code. */
export const youtubeCaptionLanguage = (code: string): string => (code === 'zh' ? 'zh-Hans' : code === 'zh-TW' ? 'zh-Hant' : code);

/**
 * Adds one caption track to a video (captions.insert, multipart: the snippet as JSON, then the SRT;
 * 400 units). YouTube reads SubRip as it is, so the file is the caption export's own (RTL lines
 * already wrapped, utils/subtitleFile.ts). Returns the caption id.
 */
export async function insertCaption(http: Http, token: string, x: { videoId: string; language: string; name: string; srt: string }): Promise<string> {
  const boundary = `cue-caption-${Math.random().toString(36).slice(2, 12)}`;
  const snippet = { snippet: { videoId: x.videoId, language: youtubeCaptionLanguage(x.language), name: x.name, isDraft: false } };
  const body = [
    `--${boundary}`, 'Content-Type: application/json; charset=UTF-8', '', JSON.stringify(snippet),
    `--${boundary}`, 'Content-Type: application/octet-stream', '', x.srt, `--${boundary}--`, '',
  ].join('\r\n');
  const r = await call(http, `${YT_UPLOAD}/captions?part=snippet&uploadType=multipart`, {
    method: 'POST', headers: { ...bearer(token), 'content-type': `multipart/related; boundary=${boundary}` }, body,
  });
  // 404 here is the video, not an upload session: a refusal, never "start the upload again".
  if (r.status === 404) throw new SocialError('fatal', 'YouTube did not find the video to add captions to.', 404, googleReason(r.body).reason);
  if (r.status !== 200) throw youtubeFailure(r.status, r.body);
  return asString(asRecord(r.body).id);
}

export const youtubeLink = (videoId: string, short: boolean): string => (short ? `https://youtube.com/shorts/${videoId}` : `https://youtu.be/${videoId}`);
