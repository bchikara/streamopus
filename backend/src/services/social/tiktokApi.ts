import { asNumber, asRecord, asString, jsonOf, SocialError, type Http, type PlatformProfile, type ReadRange } from './types';

/**
 * TikTok Content Posting API over plain REST
 * (developers.tiktok.com/doc/content-posting-api-reference-direct-post and
 * -upload-video):
 * - creator info (what this creator may post: privacy choices, comment, duet
 *   and stitch switches, longest video) before every direct post;
 * - init: a direct post (/post/publish/video/init/, video.publish) or a draft
 *   sent to the creator's TikTok inbox (/post/publish/inbox/video/init/,
 *   video.upload), each answering a publish_id and an upload address;
 * - the file PUT to that address in chunks with Content-Range (206 for each
 *   chunk, 201 when the last arrives);
 * - status fetch until it is posted, in the inbox, or failed.
 */

export const TT_API = 'https://open.tiktokapis.com/v2';
const MB = 1024 * 1024;
export const TT_MIN_CHUNK = 5 * MB;
export const TT_MAX_SINGLE = 64 * MB;
export const TT_CHUNK = 10 * MB;

export interface CreatorInfo {
  nickname: string;
  username: string;
  avatarUrl: string;
  privacyOptions: string[];
  commentDisabled: boolean;
  duetDisabled: boolean;
  stitchDisabled: boolean;
  maxDurationSec: number;
}

const PLAIN: Record<string, string> = {
  spam_risk_too_many_posts: 'TikTok says this account posted too much today. Try again tomorrow.',
  spam_risk_user_banned_from_posting: 'TikTok has stopped this account from posting.',
  reached_active_user_cap: 'TikTok has a daily limit on how many people Cue may post for, and it is reached. Try again tomorrow.',
  unaudited_client_can_only_post_to_private_accounts: 'Until TikTok approves Cue, posts can only go to private accounts. Send it to your drafts instead.',
  privacy_level_option_mismatch: 'That privacy choice is not offered for this account. Pick another.',
  url_ownership_unverified: 'TikTok could not take the file.',
  scope_not_authorized: 'Cue is missing permission to post to this account. Reconnect it in Settings > Publishing accounts.',
  access_token_invalid: 'TikTok asked Cue to sign in again.',
  rate_limit_exceeded: 'TikTok asked Cue to slow down. Cue will try again.',
  file_format_check_failed: 'TikTok did not accept the file format. Use an MP4 export.',
  duration_check_failed: 'The video is longer than this account may post.',
  frame_rate_check_failed: 'TikTok did not accept the frame rate.',
  picture_size_check_failed: 'TikTok did not accept the picture size.',
  video_pull_failed: 'TikTok could not take the file.',
};

/** TikTok's error object: {error: {code, message}}; code "ok" means success. */
export function tiktokFailure(status: number, body: unknown): SocialError {
  const err = asRecord(asRecord(body).error);
  const code = asString(err.code);
  const plain = PLAIN[code] ?? (asString(err.message) ? `TikTok refused: ${asString(err.message)}` : 'TikTok refused the post.');
  if (status === 401 || code === 'access_token_invalid') return new SocialError('auth', PLAIN.access_token_invalid, status, code);
  if (code === 'scope_not_authorized') return new SocialError('reconnect', plain, status, code);
  // TikTok's daily posting cap: wait a day, never a refusal of the video itself.
  if (code === 'spam_risk_too_many_posts') return Object.assign(new SocialError('quota', 'TikTok says this account has posted too much today. Cue will try again tomorrow.', status, code), { retryAt: new Date(Date.now() + 24 * 3600_000) });
  if (status === 429 || code === 'rate_limit_exceeded' || status >= 500 || status === 0) return new SocialError('transient', PLAIN.rate_limit_exceeded, status, code);
  return new SocialError('fatal', plain, status, code);
}

async function post(http: Http, token: string, path: string, body: unknown): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await http(`${TT_API}${path}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body) });
  } catch {
    throw new SocialError('transient', 'TikTok did not answer. Cue will try again.');
  }
  const json = await jsonOf(res);
  const code = asString(asRecord(asRecord(json).error).code);
  if (res.status !== 200 || (code && code !== 'ok')) throw tiktokFailure(res.status, json);
  return asRecord(asRecord(json).data);
}

export async function tiktokProfile(http: Http, token: string): Promise<PlatformProfile> {
  let res: Response;
  try {
    res = await http(`${TT_API}/user/info/?fields=open_id,avatar_url,display_name`, { headers: { authorization: `Bearer ${token}` } });
  } catch {
    throw new SocialError('transient', 'TikTok did not answer. Cue will try again.');
  }
  const json = await jsonOf(res);
  if (res.status !== 200) throw tiktokFailure(res.status, json);
  const user = asRecord(asRecord(asRecord(json).data).user);
  if (!asString(user.open_id)) throw new SocialError('fatal', 'TikTok did not say which account this is. Try connecting again.');
  return { externalId: asString(user.open_id), name: asString(user.display_name) || 'TikTok account', avatarUrl: asString(user.avatar_url) || undefined };
}

export async function creatorInfo(http: Http, token: string): Promise<CreatorInfo> {
  const d = await post(http, token, '/post/publish/creator_info/query/', {});
  return {
    nickname: asString(d.creator_nickname), username: asString(d.creator_username), avatarUrl: asString(d.creator_avatar_url),
    privacyOptions: Array.isArray(d.privacy_level_options) ? d.privacy_level_options.filter((x): x is string => typeof x === 'string') : [],
    commentDisabled: d.comment_disabled === true, duetDisabled: d.duet_disabled === true, stitchDisabled: d.stitch_disabled === true,
    maxDurationSec: asNumber(d.max_video_post_duration_sec),
  };
}

/** Chunks as TikTok wants them: one up to 64 MB, else 10 MB chunks with the remainder folded into the last. */
export function chunkPlan(size: number): { chunkSize: number; count: number } {
  if (size <= TT_MAX_SINGLE) return { chunkSize: size, count: 1 };
  return { chunkSize: TT_CHUNK, count: Math.floor(size / TT_CHUNK) };
}

/** Byte ranges [start, end] of each chunk (the last takes the remainder). */
export function chunkRanges(size: number): Array<[number, number]> {
  const { chunkSize, count } = chunkPlan(size);
  return Array.from({ length: count }, (_, i) => [i * chunkSize, i === count - 1 ? size - 1 : (i + 1) * chunkSize - 1] as [number, number]);
}

export interface DirectPost {
  caption: string;
  privacy: string;
  disableComment: boolean;
  disableDuet: boolean;
  disableStitch: boolean;
  /** post_info.is_aigc: TikTok shows "Creator labeled as AI-generated" (aiDisclosure.ts). */
  aiGenerated?: boolean;
  /** post_info.brand_content_toggle: TikTok's "Paid partnership" label (paidPartnership.ts); never with SELF_ONLY. */
  paidPartnership?: boolean;
}

/** Direct Post requires both brand switches; Cue never marks a post as promoting the creator's own business. */
const brandToggles = (direct: DirectPost) => ({ brand_content_toggle: direct.paidPartnership === true && direct.privacy !== 'SELF_ONLY', brand_organic_toggle: false });

export async function initUpload(http: Http, token: string, size: number, direct: DirectPost | null): Promise<{ publishId: string; uploadUrl: string }> {
  const { chunkSize, count } = chunkPlan(size);
  const source_info = { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunkSize, total_chunk_count: count };
  const d = direct
    ? await post(http, token, '/post/publish/video/init/', {
      post_info: { title: direct.caption, privacy_level: direct.privacy, disable_comment: direct.disableComment, disable_duet: direct.disableDuet, disable_stitch: direct.disableStitch, ...(direct.aiGenerated ? { is_aigc: true } : {}), ...brandToggles(direct) },
      source_info,
    })
    : await post(http, token, '/post/publish/inbox/video/init/', { source_info });
  const publishId = asString(d.publish_id);
  const uploadUrl = asString(d.upload_url);
  if (!publishId || !uploadUrl) throw new SocialError('transient', 'TikTok did not give an upload address. Cue will try again.');
  return { publishId, uploadUrl };
}

export async function uploadChunks(
  http: Http, uploadUrl: string, size: number, contentType: string, read: ReadRange, onProgress?: (sent: number) => void | Promise<void>,
): Promise<void> {
  for (const [start, end] of chunkRanges(size)) {
    const chunk = await read(start, end);
    let res: Response;
    try {
      res = await http(uploadUrl, { method: 'PUT', headers: { 'content-type': contentType, 'content-length': String(chunk.length), 'content-range': `bytes ${start}-${end}/${size}` }, body: new Uint8Array(chunk) });
    } catch {
      throw new SocialError('transient', 'The connection to TikTok dropped. Cue will try again.');
    }
    if (res.status !== 206 && res.status !== 201 && res.status !== 200) throw tiktokFailure(res.status, await jsonOf(res));
    await onProgress?.(end + 1);
  }
}

export type TtStatus =
  | { state: 'processing' }
  | { state: 'inbox' }
  | { state: 'published'; postId?: string }
  | { state: 'failed'; message: string };

const FAIL_REASON: Record<string, string> = {
  file_format_check_failed: PLAIN.file_format_check_failed,
  duration_check_failed: PLAIN.duration_check_failed,
  frame_rate_check_failed: PLAIN.frame_rate_check_failed,
  picture_size_check_failed: PLAIN.picture_size_check_failed,
  spam_risk_too_many_posts: PLAIN.spam_risk_too_many_posts,
  internal: 'TikTok had a problem on its side. Try again.',
  publish_cancelled: 'The post was cancelled on TikTok.',
};

export async function publishStatus(http: Http, token: string, publishId: string): Promise<TtStatus> {
  const d = await post(http, token, '/post/publish/status/fetch/', { publish_id: publishId });
  const status = asString(d.status);
  if (status === 'PUBLISH_COMPLETE') {
    const ids = Array.isArray(d.publicaly_available_post_id) ? d.publicaly_available_post_id : [];
    return { state: 'published', postId: ids.length ? String(ids[0]) : undefined };
  }
  if (status === 'SEND_TO_USER_INBOX') return { state: 'inbox' };
  if (status === 'FAILED') return { state: 'failed', message: FAIL_REASON[asString(d.fail_reason)] ?? 'TikTok could not post the video.' };
  return { state: 'processing' };
}
