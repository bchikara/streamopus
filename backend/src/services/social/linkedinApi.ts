import { asNumber, asRecord, asString, jsonOf, SocialError, type Http, type PlatformProfile, type ReadRange } from './types';

/**
 * LinkedIn over plain REST (learn.microsoft.com/linkedin/marketing/community-management/shares):
 * - who: /v2/userinfo (OpenID Connect: sub, name, picture); the author is
 *   urn:li:person:<sub>. With organization posting, the Company Pages the
 *   member administers from /rest/organizationAcls, named via
 *   /rest/organizations/<id>;
 * - video (Videos API): initializeUpload (owner, size) answers the video urn,
 *   upload addresses with byte ranges and an upload token; each range PUT as
 *   bytes, its ETag kept; finalizeUpload with the ETags; then the video's
 *   status until AVAILABLE;
 * - the post (Posts API): author, commentary, PUBLIC main-feed distribution,
 *   the video as media; LinkedIn answers the post urn in x-restli-id.
 * Every /rest call carries LinkedIn-Version (LINKEDIN_API_VERSION) and the
 * Rest.li 2.0 protocol header.
 *
 * OWNER-CONFIRM (LinkedIn's docs, verify in the developer portal before launch):
 * video 75 KB to 500 MB and 3 s to 30 min for the Videos API (MP4); commentary
 * up to 3,000 characters; member and app daily call limits are shown per app
 * in the portal's Analytics tab (not published), reset at midnight UTC.
 */

export const LI_API = 'https://api.linkedin.com';
export const LI_LIMITS = { commentary: 3000, minBytes: 75 * 1024, maxBytes: 500 * 1024 * 1024, minSec: 3, maxSec: 30 * 60 } as const;

const headers = (token: string, version: string, json = true): Record<string, string> => ({
  authorization: `Bearer ${token}`, 'linkedin-version': version, 'x-restli-protocol-version': '2.0.0', ...(json ? { 'content-type': 'application/json' } : {}),
});

/** Next midnight UTC, when LinkedIn's daily limits start again. */
export const nextUtcMidnight = (now = Date.now()): Date => { const d = new Date(now); d.setUTCHours(24, 0, 0, 0); return d; };

/** LinkedIn's error shape: {status, serviceErrorCode, code, message}. */
export function linkedinFailure(status: number, body: unknown, now = Date.now()): SocialError {
  const b = asRecord(body);
  const said = asString(b.message);
  if (status === 401) return new SocialError('auth', 'LinkedIn asked Cue to sign in again.', status, asString(b.code));
  if (status === 429) return Object.assign(new SocialError('quota', "LinkedIn's daily limit for Cue is used up. Cue will try again after midnight UTC.", status, 'throttled'), { retryAt: nextUtcMidnight(now) });
  if (status >= 500 || status === 0) return new SocialError('transient', 'LinkedIn did not answer. Cue will try again.', status);
  if (status === 403) return new SocialError('reconnect', 'Cue is missing permission to post for this account. Reconnect it in Settings > Publishing accounts.', status, asString(b.code));
  if (/duplicate/i.test(said)) return new SocialError('fatal', 'LinkedIn says this is the same as a recent post. Change the text and try again.', status, 'duplicate');
  return new SocialError('fatal', said ? `LinkedIn refused: ${said}` : 'LinkedIn refused the post.', status, asString(b.code));
}

async function call(http: Http, url: string, init: RequestInit): Promise<Response> {
  try {
    return await http(url, init);
  } catch {
    throw new SocialError('transient', 'LinkedIn did not answer. Cue will try again.');
  }
}

async function getJson(http: Http, token: string, version: string, path: string): Promise<Record<string, unknown>> {
  const res = await call(http, `${LI_API}${path}`, { headers: headers(token, version, false) });
  const json = await jsonOf(res);
  if (res.status !== 200) throw linkedinFailure(res.status, json);
  return asRecord(json);
}

/** Company Pages the member administers (organization posting only). A refusal leaves the list empty. */
export async function linkedinOrganizations(http: Http, token: string, version: string): Promise<Array<{ urn: string; name: string }>> {
  const acl = await getJson(http, token, version, '/rest/organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED').catch(() => ({} as Record<string, unknown>));
  const urns = (Array.isArray(acl.elements) ? acl.elements : []).map((e) => asString(asRecord(e).organization)).filter((u) => u.startsWith('urn:li:organization:')).slice(0, 20);
  const out: Array<{ urn: string; name: string }> = [];
  for (const urn of urns) {
    const org = await getJson(http, token, version, `/rest/organizations/${urn.split(':').pop() ?? ''}`).catch(() => ({} as Record<string, unknown>));
    out.push({ urn, name: asString(org.localizedName) || 'Company Page' });
  }
  return out;
}

export async function linkedinProfile(http: Http, token: string, opts: { version: string; orgPosting: boolean }): Promise<PlatformProfile> {
  const res = await call(http, `${LI_API}/v2/userinfo`, { headers: { authorization: `Bearer ${token}` } });
  const json = asRecord(await jsonOf(res));
  if (res.status !== 200) throw linkedinFailure(res.status, json);
  const sub = asString(json.sub);
  if (!sub) throw new SocialError('fatal', 'LinkedIn did not say which account this is. Try connecting again.');
  const organizations = opts.orgPosting ? await linkedinOrganizations(http, token, opts.version) : undefined;
  return { externalId: sub, name: asString(json.name) || 'LinkedIn member', avatarUrl: asString(json.picture) || undefined, organizations };
}

export const personUrn = (externalId: string): string => `urn:li:person:${externalId}`;

export interface LiUpload { video: string; uploadToken: string; parts: Array<{ url: string; first: number; last: number }> }

export async function initializeVideo(http: Http, token: string, version: string, owner: string, size: number): Promise<LiUpload> {
  const body = { initializeUploadRequest: { owner, fileSizeBytes: size, uploadCaptions: false, uploadThumbnail: false } };
  const res = await call(http, `${LI_API}/rest/videos?action=initializeUpload`, { method: 'POST', headers: headers(token, version), body: JSON.stringify(body) });
  const json = await jsonOf(res);
  if (res.status !== 200) throw linkedinFailure(res.status, json);
  const v = asRecord(asRecord(json).value);
  const parts = (Array.isArray(v.uploadInstructions) ? v.uploadInstructions : []).map((i) => {
    const r = asRecord(i);
    return { url: asString(r.uploadUrl), first: asNumber(r.firstByte), last: asNumber(r.lastByte) };
  }).filter((p) => p.url && p.last >= p.first);
  const video = asString(v.video);
  if (!video || !parts.length) throw new SocialError('transient', 'LinkedIn did not give an upload address. Cue will try again.');
  return { video, uploadToken: asString(v.uploadToken), parts };
}

/** PUTs each range LinkedIn asked for; answers the ETags in order. An address that ran out starts the upload again. */
export async function uploadVideoParts(http: Http, token: string, up: LiUpload, read: ReadRange, onProgress?: (sent: number) => void | Promise<void>): Promise<string[]> {
  const etags: string[] = [];
  for (const part of up.parts) {
    const bytes = await read(part.first, part.last);
    let res: Response;
    try {
      res = await http(part.url, { method: 'PUT', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/octet-stream' }, body: new Uint8Array(bytes) });
    } catch {
      throw new SocialError('transient', 'The connection to LinkedIn dropped. Cue will try again.');
    }
    if (res.status === 400 || res.status === 403 || res.status === 404) throw new SocialError('expired', 'The LinkedIn upload ran out of time. Cue will start it again.', res.status);
    if (res.status !== 200 && res.status !== 201) throw linkedinFailure(res.status, await jsonOf(res));
    const etag = res.headers.get('etag') ?? '';
    if (!etag) throw new SocialError('transient', 'LinkedIn did not confirm a part. Cue will try again.');
    etags.push(etag);
    await onProgress?.(part.last + 1);
  }
  return etags;
}

export async function finalizeVideo(http: Http, token: string, version: string, up: LiUpload, etags: string[]): Promise<void> {
  const body = { finalizeUploadRequest: { video: up.video, uploadToken: up.uploadToken, uploadedPartIds: etags } };
  const res = await call(http, `${LI_API}/rest/videos?action=finalizeUpload`, { method: 'POST', headers: headers(token, version), body: JSON.stringify(body) });
  if (res.status !== 200 && res.status !== 201 && res.status !== 204) throw linkedinFailure(res.status, await jsonOf(res));
}

export type LiVideoState = { state: 'processing' } | { state: 'available' } | { state: 'failed'; message: string };

export async function videoStatus(http: Http, token: string, version: string, video: string): Promise<LiVideoState> {
  const d = await getJson(http, token, version, `/rest/videos/${encodeURIComponent(video)}`);
  const status = asString(d.status);
  if (status === 'AVAILABLE') return { state: 'available' };
  if (status === 'PROCESSING_FAILED') return { state: 'failed', message: 'LinkedIn could not process the video. Check that it is an MP4 between 3 seconds and 30 minutes.' };
  return { state: 'processing' };
}

/**
 * Commentary is LinkedIn's "little text": reserved characters must be
 * escaped or the text is cut short. A #word becomes a hashtag the way
 * LinkedIn writes one ({hashtag|\#|word}).
 */
export function littleText(text: string): string {
  const escaped = text.replace(/[\\|{}@[\]()<>#*_~]/g, (c) => `\\${c}`);
  return escaped.replace(/\\#([\p{L}\p{N}_]+)/gu, (_m, tag: string) => `{hashtag|\\#|${tag.replace(/\\_/g, '_')}}`);
}

export interface LiPost { author: string; commentary: string; video: string; title: string }

/** Creates the post; answers its urn (urn:li:share:... or urn:li:ugcPost:...). */
export async function createPost(http: Http, token: string, version: string, p: LiPost): Promise<string> {
  const body = {
    author: p.author, commentary: littleText(p.commentary), visibility: 'PUBLIC',
    distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
    content: { media: { title: p.title.slice(0, 200), id: p.video } },
    lifecycleState: 'PUBLISHED', isReshareDisabledByAuthor: false,
  };
  const res = await call(http, `${LI_API}/rest/posts`, { method: 'POST', headers: headers(token, version), body: JSON.stringify(body) });
  if (res.status !== 201 && res.status !== 200) throw linkedinFailure(res.status, await jsonOf(res));
  const urn = res.headers.get('x-restli-id') ?? '';
  if (!urn) throw new SocialError('fatal', 'LinkedIn did not say where the post is. Check your LinkedIn profile.');
  return urn;
}

export const linkedinPostUrl = (urn: string): string => `https://www.linkedin.com/feed/update/${urn}/`;
