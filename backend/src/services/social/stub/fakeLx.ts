import { asNumber, asRecord, asString } from '../types';
import { guard, revokeEndpoint, startGuard, tokenEndpoint } from './fakeTokens';
import { nextNumber, notFound, onReset, reply, type Req } from './fakeState';
import { xUsers } from './fakeXUsers';

/**
 * Fake LinkedIn (OAuth, /v2/userinfo, Videos API initializeUpload -> ranged
 * PUTs with ETags -> finalizeUpload -> AVAILABLE, Posts API with
 * x-restli-id) and X (OAuth 2.0, /2/users/me, media v2
 * initialize/append/finalize/STATUS, /2/tweets). Uploads only count bytes.
 */

export const STUB_LINKEDIN = { sub: 'stubLinkedInMember01', name: 'Stub LinkedIn member' } as const;
export const STUB_X = { id: '1800000000000000001', name: 'Stub X account', username: 'stubx' } as const;

const LI_PART = 4 * 1024 * 1024;

interface LiVideo { total: number; got: number; finalized: boolean; parts: number }
interface XMedia { total: number; got: number; finalized: boolean }

const liVideos = new Map<string, LiVideo>();
const xMedia = new Map<string, XMedia>();
onReset(() => { liVideos.clear(); xMedia.clear(); });

export function linkedinWww(req: Req): Response {
  if (req.method === 'POST' && req.path === '/oauth/v2/accessToken') return tokenEndpoint('linkedin', req);
  if (req.method === 'POST' && req.path === '/oauth/v2/revoke') return revokeEndpoint('linkedin', req);
  const m = /^\/dms-uploads\/stub\/([^/]+)\/(\d+)$/.exec(req.path);
  if (req.method === 'PUT' && m) {
    const denied = guard('linkedin', req);
    if (denied) return denied;
    const v = liVideos.get(decodeURIComponent(m[1]));
    if (!v || v.finalized) return reply(404, { status: 404, message: 'Upload URL not found or expired' });
    v.got += req.bytes;
    return reply(200, undefined, { etag: `"stub-etag-${m[2]}-${nextNumber()}"` });
  }
  return notFound(req);
}

function liInitialize(req: Req): Response {
  const stop = startGuard('linkedin');
  if (stop) return stop;
  const r = asRecord(req.json.initializeUploadRequest);
  const size = asNumber(r.fileSizeBytes);
  if (!asString(r.owner) || size <= 0) return reply(400, { status: 400, message: 'owner and fileSizeBytes are required' });
  const video = `urn:li:video:D4E10STUB${nextNumber()}`;
  const count = Math.max(1, Math.ceil(size / LI_PART));
  liVideos.set(video, { total: size, got: 0, finalized: false, parts: count });
  const uploadInstructions = Array.from({ length: count }, (_, i) => ({
    uploadUrl: `https://www.linkedin.com/dms-uploads/stub/${encodeURIComponent(video)}/${i}`,
    firstByte: i * LI_PART, lastByte: Math.min(size, (i + 1) * LI_PART) - 1,
  }));
  return reply(200, { value: { video, uploadToken: '', uploadUrlsExpireAt: Date.now() + 86_400_000, uploadInstructions } });
}

function liFinalize(req: Req): Response {
  const r = asRecord(req.json.finalizeUploadRequest);
  const v = liVideos.get(asString(r.video));
  const ids = Array.isArray(r.uploadedPartIds) ? r.uploadedPartIds : [];
  if (!v || ids.length !== v.parts) return reply(400, { status: 400, message: 'Uploaded parts do not match the upload instructions' });
  v.finalized = true;
  return reply(200);
}

export function linkedinApi(req: Req): Response {
  const denied = guard('linkedin', req);
  if (denied) return denied;
  const p = req.path;
  if (req.method === 'GET' && p === '/v2/userinfo') {
    return reply(200, { sub: STUB_LINKEDIN.sub, name: STUB_LINKEDIN.name, given_name: 'Stub', family_name: 'Member', picture: 'https://media.licdn.com/stub-avatar.jpg', locale: { country: 'US', language: 'en' } });
  }
  if (req.method === 'GET' && p === '/rest/organizationAcls') return reply(200, { elements: [], paging: { count: 0, start: 0 } });
  if (req.method === 'POST' && p === '/rest/videos') {
    const action = req.url.searchParams.get('action');
    if (action === 'initializeUpload') return liInitialize(req);
    if (action === 'finalizeUpload') return liFinalize(req);
  }
  if (req.method === 'GET' && p.startsWith('/rest/videos/')) {
    const urn = decodeURIComponent(p.slice('/rest/videos/'.length));
    const v = liVideos.get(urn);
    if (!v) return reply(404, { status: 404, message: 'Video not found' });
    return reply(200, { id: urn, status: v.finalized && v.got >= v.total ? 'AVAILABLE' : 'WAITING_UPLOAD' });
  }
  if (req.method === 'POST' && p === '/rest/posts') {
    const media = asRecord(asRecord(req.json.content).media);
    if (!liVideos.get(asString(media.id))?.finalized) return reply(422, { status: 422, message: 'The video is not available' });
    return reply(201, undefined, { 'x-restli-id': `urn:li:share:70000000000${nextNumber()}` });
  }
  return notFound(req);
}

function xInit(req: Req): Response {
  const stop = startGuard('x');
  if (stop) return stop;
  const id = `18${String(nextNumber()).padStart(17, '0')}`;
  xMedia.set(id, { total: asNumber(req.json.total_bytes), got: 0, finalized: false });
  return reply(200, { data: { id, media_key: `7_${id}`, expires_after_secs: 86_400 } });
}

function xMediaCall(req: Req, id: string, step: string): Response {
  const m = xMedia.get(id);
  if (!m) return reply(404, { title: 'Not Found Error', type: 'https://api.x.com/2/problems/resource-not-found', status: 404, detail: 'Media not found' });
  if (step === 'append') {
    m.got += req.bytes;
    return reply(204);
  }
  if (m.got < m.total) return reply(400, { title: 'Invalid Request', type: 'https://api.x.com/2/problems/invalid-request', status: 400, detail: 'File size does not match the declared total_bytes.' });
  m.finalized = true;
  return reply(200, { data: { id, media_key: `7_${id}`, size: m.total, expires_after_secs: 86_400, processing_info: { state: 'pending', check_after_secs: 1 } } });
}

function xStatus(req: Req): Response {
  const id = req.url.searchParams.get('media_id') ?? '';
  const m = xMedia.get(id);
  if (!m || !m.finalized) return reply(404, { title: 'Not Found Error', status: 404, detail: 'Media not found' });
  return reply(200, { data: { id, media_key: `7_${id}`, processing_info: { state: 'succeeded', progress_percent: 100 } } });
}

export function xApi(req: Req): Response {
  const p = req.path;
  if (req.method === 'POST' && p === '/2/oauth2/token') return tokenEndpoint('x', req);
  if (req.method === 'POST' && p === '/2/oauth2/revoke') return revokeEndpoint('x', req);
  const denied = guard('x', req);
  if (denied) return denied;
  const users = xUsers(req, STUB_X);
  if (users) return users;
  if (req.method === 'GET' && p === '/2/users/me') {
    return reply(200, { data: { id: STUB_X.id, name: STUB_X.name, username: STUB_X.username, profile_image_url: 'https://pbs.twimg.com/stub-avatar.jpg', subscription_type: 'None' } });
  }
  if (req.method === 'POST' && p === '/2/media/upload/initialize') return xInit(req);
  const m = /^\/2\/media\/upload\/([^/]+)\/(append|finalize)$/.exec(p);
  if (req.method === 'POST' && m) return xMediaCall(req, decodeURIComponent(m[1]), m[2]);
  if (req.method === 'GET' && p === '/2/media/upload' && req.url.searchParams.get('command') === 'STATUS') return xStatus(req);
  const del = /^\/2\/tweets\/(\d+)$/.exec(p);
  if (req.method === 'DELETE' && del) return reply(200, { data: { deleted: true } });
  if (req.method === 'POST' && p === '/2/tweets') {
    const ids = asRecord(req.json.media).media_ids;
    const mediaId = Array.isArray(ids) ? asString(ids[0]) : '';
    if (mediaId && !xMedia.get(mediaId)?.finalized) return reply(400, { title: 'Invalid Request', status: 400, detail: 'Your media IDs are invalid.' });
    const id = `19${String(nextNumber()).padStart(17, '0')}`;
    return reply(201, { data: { id, text: asString(req.json.text), edit_history_tweet_ids: [id] } });
  }
  return notFound(req);
}
