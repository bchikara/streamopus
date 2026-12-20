import { asNumber, asRecord, asString } from '../types';
import { guard, revokeEndpoint, startGuard, TIKTOK_OPEN_ID, tokenEndpoint } from './fakeTokens';
import { nextNumber, notePartnership, notFound, onReset, reply, type Req } from './fakeState';
import { markThumbnail, youtubeLive } from './fakeYoutubeLive';
import { youtubeData } from './fakeYoutubeData';
import { youtubeComments } from './fakeYoutubeComments';

/**
 * Fake YouTube (Google OAuth + Data API v3 + resumable upload) and TikTok
 * (Login Kit tokens + Content Posting API). Uploads only count bytes.
 */

export const STUB_YOUTUBE = { id: 'UCstubYouTubeChannel00001', title: 'Stub YouTube channel', handle: '@stubyoutube' } as const;
export const STUB_TIKTOK = { openId: TIKTOK_OPEN_ID, name: 'Stub TikTok account', username: 'stubtiktok' } as const;

const YT_UPLOAD_BASE = 'https://www.googleapis.com/upload/youtube/v3/videos';
const TT_UPLOAD_BASE = 'https://open-upload.tiktokapis.com/video/';

interface YtSession { total: number; got: number; videoId: string; privacy: string; title: string }
interface TtPublish { total: number; got: number; direct: boolean; postId: string }

/** A caption track the fake took (captions.insert): kept so checks and e2e can read what YouTube would show. */
export interface StubCaption { id: string; videoId: string; language: string; name: string; srt: string }

const ytSessions = new Map<string, YtSession>();
const ytVideos = new Map<string, { privacy: string; title: string }>();
const ytCaptions: StubCaption[] = [];
const ttPublishes = new Map<string, TtPublish>();
const ttUploads = new Map<string, string>();
onReset(() => { ytSessions.clear(); ytVideos.clear(); ytCaptions.length = 0; ttPublishes.clear(); ttUploads.clear(); });

export function googleOAuth(req: Req): Response {
  if (req.method === 'POST' && req.path === '/token') return tokenEndpoint('youtube', req);
  if (req.method === 'POST' && req.path === '/revoke') return revokeEndpoint('youtube', req);
  return notFound(req);
}

const channel = () => ({
  kind: 'youtube#channel', id: STUB_YOUTUBE.id,
  snippet: { title: STUB_YOUTUBE.title, customUrl: STUB_YOUTUBE.handle, thumbnails: { default: { url: 'https://yt3.ggpht.com/stub-avatar.jpg' } } },
});

function videosList(req: Req): Response {
  const id = req.url.searchParams.get('id') ?? '';
  const v = ytVideos.get(id);
  if (!v) return reply(200, { kind: 'youtube#videoListResponse', items: [] });
  return reply(200, {
    kind: 'youtube#videoListResponse',
    items: [{ id, status: { uploadStatus: 'processed', privacyStatus: v.privacy }, processingDetails: { processingStatus: 'succeeded' } }],
  });
}

function startResumable(req: Req): Response {
  const stop = startGuard('youtube');
  if (stop) return stop;
  const sid = `stub-upload-${nextNumber()}`;
  const status = asRecord(req.json.status);
  // Like YouTube, a part not named in part= is ignored.
  const parts = (req.url.searchParams.get('part') ?? '').split(',');
  const paid = parts.includes('paidProductPlacementDetails') && asRecord(req.json.paidProductPlacementDetails).hasPaidProductPlacement === true;
  notePartnership({ platform: 'youtube', paidPartnership: paid });
  ytSessions.set(sid, {
    total: Number(req.headers.get('x-upload-content-length') ?? '0'), got: 0, videoId: '',
    privacy: asString(status.privacyStatus) || 'private', title: asString(asRecord(req.json.snippet).title),
  });
  return reply(200, undefined, { location: `${YT_UPLOAD_BASE}?uploadType=resumable&upload_id=${sid}` });
}

function ytFinished(s: YtSession): Response {
  if (!s.videoId) {
    s.videoId = `stub${String(nextNumber()).padStart(7, '0')}`;
    ytVideos.set(s.videoId, { privacy: s.privacy, title: s.title });
  }
  return reply(200, { kind: 'youtube#video', id: s.videoId, snippet: { title: s.title }, status: { uploadStatus: 'uploaded', privacyStatus: s.privacy } });
}

function putResumable(req: Req, sid: string): Response {
  const s = ytSessions.get(sid);
  if (!s) return reply(404, { error: { code: 404, message: 'Upload session not found.', errors: [{ reason: 'notFound' }] } });
  const range = req.headers.get('content-range') ?? '';
  const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(range);
  if (m && Number(m[1]) <= s.got) s.got = Math.max(s.got, Number(m[2]) + 1);
  if (s.total > 0 && s.got >= s.total) return ytFinished(s);
  return reply(308, undefined, s.got > 0 ? { range: `bytes=0-${s.got - 1}` } : {});
}

/** The caption tracks the fake holds for a video (all videos when none is named). */
export const stubCaptions = (videoId?: string): StubCaption[] => ytCaptions.filter((c) => !videoId || c.videoId === videoId).map((c) => ({ ...c }));

/** multipart/related: part 1 the snippet (JSON), part 2 the caption file. */
function multipartParts(req: Req): string[] {
  const m = /boundary=([^;]+)/i.exec(req.headers.get('content-type') ?? '');
  if (!m) return [];
  return req.text.split(`--${m[1].trim()}`).slice(1, -1).map((part) => {
    const at = part.indexOf('\r\n\r\n');
    return at < 0 ? '' : part.slice(at + 4).replace(/\r\n$/, '');
  });
}

function insertCaption(req: Req): Response {
  if (req.url.searchParams.get('uploadType') !== 'multipart') return reply(400, { error: { code: 400, message: 'uploadType=multipart is required.', errors: [{ reason: 'badRequest' }] } });
  const [meta, file] = multipartParts(req);
  let snippet: Record<string, unknown> = {};
  try { snippet = asRecord(asRecord(JSON.parse(meta ?? '') as unknown).snippet); } catch { snippet = {}; }
  const videoId = asString(snippet.videoId);
  if (!ytVideos.has(videoId)) return reply(404, { error: { code: 404, message: 'Video not found.', errors: [{ reason: 'videoNotFound' }] } });
  if (!asString(snippet.language) || !file) return reply(400, { error: { code: 400, message: 'Caption language and file are required.', errors: [{ reason: 'invalidMetadata' }] } });
  const c: StubCaption = { id: `stubcap${nextNumber()}`, videoId, language: asString(snippet.language), name: asString(snippet.name), srt: file };
  ytCaptions.push(c);
  return reply(200, { kind: 'youtube#caption', id: c.id, snippet: { videoId, language: c.language, name: c.name, status: 'serving' } });
}

export function youtubeApi(req: Req): Response {
  const denied = guard('youtube', req);
  if (denied) return denied;
  const p = req.path;
  const data = youtubeData(req, STUB_YOUTUBE);
  if (data) return data;
  const comments = youtubeComments(req, STUB_YOUTUBE.id);
  if (comments) return comments;
  if (req.method === 'GET' && p === '/youtube/v3/channels') return reply(200, { kind: 'youtube#channelListResponse', items: [channel()] });
  if (req.method === 'GET' && p === '/youtube/v3/videos') return videosList(req);
  const live = youtubeLive(req);
  if (live) return live;
  if (req.method === 'DELETE' && p === '/youtube/v3/videos') {
    const id = req.url.searchParams.get('id') ?? '';
    return ytVideos.delete(id) ? reply(204) : reply(404, { error: { code: 404, message: 'Video not found.', errors: [{ reason: 'videoNotFound' }] } });
  }
  if (p === '/upload/youtube/v3/videos') {
    const sid = req.url.searchParams.get('upload_id');
    if (req.method === 'PUT' && sid) return putResumable(req, sid);
    if (req.method === 'POST' && !sid) return startResumable(req);
  }
  if (req.method === 'POST' && p === '/upload/youtube/v3/captions') return insertCaption(req);
  if (req.method === 'POST' && p === '/upload/youtube/v3/thumbnails/set') {
    markThumbnail(req.url.searchParams.get('videoId') ?? '');
    return reply(200, { kind: 'youtube#thumbnailSetResponse', items: [{ default: { url: 'https://i.ytimg.com/vi/stub/default.jpg' } }] });
  }
  return notFound(req);
}

const ttOk = (data: unknown): Response => reply(200, { data, error: { code: 'ok', message: '', log_id: 'stub-log' } });

function ttInit(req: Req, direct: boolean): Response {
  const stop = startGuard('tiktok');
  if (stop) return stop;
  if (direct) {
    // Direct Post requires both brand switches (Content Posting API reference).
    const info = asRecord(req.json.post_info);
    if (typeof info.brand_content_toggle !== 'boolean' || typeof info.brand_organic_toggle !== 'boolean') {
      return reply(400, { data: {}, error: { code: 'invalid_params', message: 'brand_content_toggle and brand_organic_toggle are required.', log_id: 'stub-log' } });
    }
    notePartnership({ platform: 'tiktok', paidPartnership: info.brand_content_toggle, brandOrganic: info.brand_organic_toggle });
  }
  const n = nextNumber();
  const publishId = `v_pub_file~v2-1.stub${n}`;
  const uploadId = `stub${n}`;
  ttPublishes.set(publishId, { total: asNumber(asRecord(req.json.source_info).video_size), got: 0, direct, postId: String(7_400_000_000_000 + n) });
  ttUploads.set(uploadId, publishId);
  return ttOk({ publish_id: publishId, upload_url: `${TT_UPLOAD_BASE}?upload_id=${uploadId}&upload_token=stub` });
}

function ttStatus(req: Req): Response {
  const pub = ttPublishes.get(asString(req.json.publish_id));
  if (!pub) return reply(400, { data: {}, error: { code: 'invalid_params', message: 'publish_id was not found.', log_id: 'stub-log' } });
  if (pub.got < pub.total) return ttOk({ status: 'PROCESSING_UPLOAD', uploaded_bytes: pub.got });
  if (!pub.direct) return ttOk({ status: 'SEND_TO_USER_INBOX', uploaded_bytes: pub.got });
  return ttOk({ status: 'PUBLISH_COMPLETE', publicaly_available_post_id: [Number(pub.postId)], uploaded_bytes: pub.got });
}

const creatorInfo = () => ({
  creator_avatar_url: 'https://p16.tiktokcdn.com/stub-avatar.jpg', creator_username: STUB_TIKTOK.username, creator_nickname: STUB_TIKTOK.name,
  privacy_level_options: ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'],
  comment_disabled: false, duet_disabled: false, stitch_disabled: false, max_video_post_duration_sec: 600,
});

export function tiktokApi(req: Req): Response {
  const p = req.path;
  if (req.method === 'POST' && p === '/v2/oauth/token/') return tokenEndpoint('tiktok', req);
  if (req.method === 'POST' && p === '/v2/oauth/revoke/') return revokeEndpoint('tiktok', req);
  const denied = guard('tiktok', req);
  if (denied) return denied;
  if (req.method === 'GET' && p === '/v2/user/info/') {
    return ttOk({ user: { open_id: STUB_TIKTOK.openId, union_id: 'stub-union-1', display_name: STUB_TIKTOK.name, avatar_url: 'https://p16.tiktokcdn.com/stub-avatar.jpg' } });
  }
  if (req.method !== 'POST') return notFound(req);
  if (p === '/v2/post/publish/creator_info/query/') return ttOk(creatorInfo());
  if (p === '/v2/post/publish/video/init/') return ttInit(req, true);
  if (p === '/v2/post/publish/inbox/video/init/') return ttInit(req, false);
  if (p === '/v2/post/publish/status/fetch/') return ttStatus(req);
  return notFound(req);
}

/** The chunk PUTs to the upload address init handed out (no token: the address is the permission). */
export function tiktokUpload(req: Req): Response {
  const pub = ttPublishes.get(ttUploads.get(req.url.searchParams.get('upload_id') ?? '') ?? '');
  if (req.method !== 'PUT' || !pub) return reply(404, { error: { code: 'not_found', message: 'Upload address not found.' } });
  pub.got += req.bytes;
  return reply(pub.got >= pub.total ? 201 : 206);
}
