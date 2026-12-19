import { asString, type MetaPlatform, type PublishPlatform } from '../types';
import { apiDenied, refreshDenied } from './fakeFaults';
import { guard, startGuard } from './fakeTokens';
import { metaData } from './fakeMetaData';
import { authFault, clearAuthFault, CODE_PREFIX, mint, nextNumber, notePartnership, notFound, onReset, platformOfToken, reply, tokenOk, useCode, type Req } from './fakeState';

/**
 * Fake Meta Graph API for Instagram and Facebook Pages: the code -> short ->
 * long-lived user token swap, /me and /me/accounts (one Page with a linked
 * Instagram professional account), the Page token re-read, revoke, and the
 * publishing calls (Instagram container -> FINISHED -> publishing limit ->
 * media_publish -> permalink; Facebook feed video by file_url, reel
 * start/rupload/finish, video status). Which of the two platforms a call is
 * for comes from its token (stub-instagram-... or stub-facebook-...), and
 * for a code exchange from the code (stub-code-instagram-...).
 */

export const STUB_META = {
  userId: '10000000000000001', userName: 'Stub Meta user',
  pageId: '100000000000001', pageName: 'Stub Facebook Page',
  igId: '17841400000000001', igUsername: 'stubinstagram', igName: 'Stub Instagram account',
} as const;

const containers = new Map<string, { published: boolean }>();
const igMedia = new Map<string, string>();
const fbVideos = new Map<string, string>();
let igPosts = 0;
onReset(() => { containers.clear(); igMedia.clear(); fbVideos.clear(); igPosts = 0; });

const metaOf = (p: PublishPlatform | null): MetaPlatform | null => (p === 'instagram' || p === 'facebook' ? p : null);
const oauthError = (message: string): Response => reply(400, { error: { message, type: 'OAuthException', code: 100, fbtrace_id: 'stub-trace' } });

function codeSwap(req: Req): Response {
  const code = req.form.get('code') ?? '';
  const m = new RegExp(`^${CODE_PREFIX}(instagram|facebook)-`).exec(code);
  if (!useCode(code)) return oauthError('This authorization code has expired or has been used.');
  const p: MetaPlatform = m ? (m[1] as MetaPlatform) : 'facebook';
  clearAuthFault(p);
  return reply(200, { access_token: mint(p, 'short'), token_type: 'bearer', expires_in: 3600 });
}

function longLivedSwap(req: Req): Response {
  const user = req.form.get('fb_exchange_token') ?? '';
  const p = metaOf(platformOfToken(user));
  if (!p) return reply(400, { error: { message: 'Invalid OAuth access token.', type: 'OAuthException', code: 190, fbtrace_id: 'stub-trace' } });
  const fault = authFault(p);
  if (fault) return refreshDenied(p, fault);
  if (!tokenOk(p, user)) return refreshDenied(p, 'expired');
  return reply(200, { access_token: mint(p, 'at'), token_type: 'bearer', expires_in: 60 * 86_400 });
}

function pageRow(p: MetaPlatform): Record<string, unknown> {
  return {
    id: STUB_META.pageId, name: STUB_META.pageName, access_token: mint(p, 'page'),
    tasks: ['ADVERTISE', 'ANALYZE', 'CREATE_CONTENT', 'MESSAGING', 'MODERATE', 'MANAGE'],
    picture: { data: { url: 'https://scontent.xx.fbcdn.net/stub-page.jpg' } },
    instagram_business_account: { id: STUB_META.igId, username: STUB_META.igUsername, name: STUB_META.igName, profile_picture_url: 'https://scontent.cdninstagram.com/stub-ig.jpg' },
  };
}

function igContainer(req: Req, igId: string): Response {
  const stop = startGuard('instagram');
  if (stop) return stop;
  if (igId !== STUB_META.igId) return oauthError('Unsupported post request. Object does not exist.');
  if (!req.form.get('video_url')) return oauthError('The parameter video_url is required.');
  notePartnership({ platform: 'instagram', paidPartnership: req.form.get('is_paid_partnership') === 'true' });
  const id = `1790000000${nextNumber()}`;
  containers.set(id, { published: false });
  return reply(200, { id });
}

function igPublish(req: Req): Response {
  const c = containers.get(req.form.get('creation_id') ?? '');
  if (!c || c.published) return oauthError('The media is not ready for publishing, please wait for a moment.');
  c.published = true;
  igPosts += 1;
  const id = `1800000000${nextNumber()}`;
  igMedia.set(id, `https://www.instagram.com/reel/Stub${id.slice(-6)}/`);
  return reply(200, { id });
}

function fbVideo(req: Req, pageId: string): Response {
  const stop = startGuard('facebook');
  if (stop) return stop;
  if (pageId !== STUB_META.pageId) return oauthError('Unsupported post request. Object does not exist.');
  if (!req.form.get('file_url')) return oauthError('The parameter file_url is required.');
  const id = `1200000000${nextNumber()}`;
  fbVideos.set(id, `/${STUB_META.pageId}/videos/${id}/`);
  return reply(200, { id });
}

function fbReelPhase(req: Req, pageId: string): Response {
  const phase = asString(req.json.upload_phase) || req.url.searchParams.get('upload_phase') || '';
  if (phase === 'start') {
    const stop = startGuard('facebook');
    if (stop) return stop;
    if (pageId !== STUB_META.pageId) return oauthError('Unsupported post request. Object does not exist.');
    const id = `1300000000${nextNumber()}`;
    return reply(200, { video_id: id, upload_url: `https://rupload.facebook.com/video-upload/v23.0/${id}` });
  }
  if (phase === 'finish') {
    const id = req.url.searchParams.get('video_id') ?? '';
    fbVideos.set(id, `/reel/${id}/`);
    return reply(200, { success: true });
  }
  return oauthError('upload_phase must be start or finish.');
}

function graphGet(req: Req, p: MetaPlatform, parts: string[]): Response {
  const [id, edge] = parts;
  const data = metaData(req, parts, STUB_META);
  if (data) return data;
  if (id === 'me' && !edge) return reply(200, { id: STUB_META.userId, name: STUB_META.userName });
  if (id === 'me' && edge === 'accounts') return reply(200, { data: [pageRow(p)], paging: {} });
  if (edge === 'content_publishing_limit') return reply(200, { data: [{ config: { quota_total: 50, quota_duration: 86400 }, quota_usage: igPosts }] });
  if (edge) return notFound(req);
  if (id === STUB_META.pageId) return reply(200, { id, access_token: mint(p, 'page') });
  const c = containers.get(id);
  if (c) return reply(200, { id, status_code: c.published ? 'PUBLISHED' : 'FINISHED', status: c.published ? 'Published' : 'Finished: Media has been uploaded and it is ready to be published.' });
  const permalink = igMedia.get(id);
  if (permalink) return reply(200, { id, permalink });
  const link = fbVideos.get(id);
  if (link) {
    const done = { status: 'complete' };
    return reply(200, { id, permalink_url: link, status: { video_status: 'ready', uploading_phase: done, processing_phase: done, publishing_phase: { ...done, publish_status: 'published' } } });
  }
  return oauthError(`Unsupported get request. Object with ID '${id}' does not exist.`);
}

function graphPost(req: Req, parts: string[], video: boolean): Response {
  const [id, edge] = parts;
  if (video && edge === 'videos') return fbVideo(req, id);
  if (edge === 'media') return igContainer(req, id);
  if (edge === 'media_publish') return igPublish(req);
  if (edge === 'video_reels') return fbReelPhase(req, id);
  return notFound(req);
}

function rupload(req: Req): Response {
  const id = req.path.split('/').filter(Boolean).pop() ?? '';
  const p = metaOf(platformOfToken(req.bearer));
  if (!p) return apiDenied('facebook', 'expired');
  const denied = guard(p, req);
  if (denied) return denied;
  if (!req.headers.get('file_url')) return reply(400, { debug_info: { type: 'ProcessingFailedError', message: 'file_url header is missing' } });
  return reply(200, { success: true, video_id: id });
}

/** graph.facebook.com, graph-video.facebook.com and rupload.facebook.com. */
export function metaApi(req: Req): Response {
  if (req.url.host === 'rupload.facebook.com') return rupload(req);
  const parts = req.path.replace(/^\/v\d+\.\d+/, '').split('/').filter(Boolean).map(decodeURIComponent);
  if (parts[0] === 'oauth' && parts[1] === 'access_token') {
    return req.form.get('grant_type') === 'fb_exchange_token' ? longLivedSwap(req) : codeSwap(req);
  }
  // Revoke uses the app token (id|secret), never a person's.
  if (req.method === 'DELETE' && parts[1] === 'permissions') return reply(200, { success: true });
  const p = metaOf(platformOfToken(req.bearer));
  if (!p) return apiDenied('facebook', 'expired');
  const denied = guard(p, req);
  if (denied) return denied;
  if (req.method === 'GET') return graphGet(req, p, parts);
  if (req.method === 'POST') return graphPost(req, parts, req.url.host === 'graph-video.facebook.com');
  return notFound(req);
}
