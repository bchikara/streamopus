import { randomBytes } from 'crypto';
import type { Http, PublishPlatform } from '../types';
import { linkedinApi, linkedinWww, xApi } from './fakeLx';
import { metaApi } from './fakeMeta';
import { googleOAuth, tiktokApi, tiktokUpload, youtubeApi } from './fakeYoutubeTiktok';
import { youtubeAnalyticsApi } from './fakeYoutubeData';
import { CODE_PREFIX, faultTable, notFound, readReq, rememberScope, resetAll, setFault, type Req, type StubFault } from './fakeState';

/**
 * An in-process fake of the six publishing platforms (YouTube, TikTok,
 * Instagram, Facebook Pages, LinkedIn, X), answering the same addresses,
 * methods and reply shapes the real adapters in services/social/ use, so
 * connect, refresh, profile and the whole publish flow run with no network.
 * Hand `fakePlatformHttp()` to anything that takes an `Http`.
 *
 * Each platform has one fixed account (fakeYoutubeTiktok.ts STUB_YOUTUBE,
 * STUB_TIKTOK; fakeMeta.ts STUB_META; fakeLx.ts STUB_LINKEDIN, STUB_X), so a
 * reconnect updates the same SocialAccount row. Tokens are opaque
 * `stub-<platform>-<kind>-<n>`; revoked (and X's rotated refresh) tokens
 * stop working, any other token of the platform's shape works, so a server
 * restarted mid-test keeps its connections.
 *
 * Faults (setStubFault), per platform, in memory:
 * - 'expired' / 'revoked': every call with an access token answers the
 *   platform's dead-token 401, the refresh grant is refused; a new code
 *   exchange (a reconnect) clears it.
 * - 'transient': the next `count` (default 2) publish-start calls answer
 *   503, then the fault clears itself.
 * - 'policy': the publish-start call is refused for content/policy (kind
 *   'fatal' in the current mapping) until cleared.
 * `refreshExpiresInSec` makes the next token issue report that refresh
 * lifetime (TikTok refresh_expires_in, LinkedIn refresh_token_expires_in).
 */

export type { StubFault } from './fakeState';
export { STUB_YOUTUBE, STUB_TIKTOK, stubCaptions, type StubCaption } from './fakeYoutubeTiktok';
export { STUB_META } from './fakeMeta';
export { setStubMetaFollowers } from './fakeMetaData';
export { STUB_LINKEDIN, STUB_X } from './fakeLx';
export { fakeBroadcasts, type FakeBroadcast } from './fakeYoutubeLive';
export { stubPartnerships, type StubPartnership } from './fakeState';

type Route = (req: Req) => Response;

const HOSTS: Record<string, Route> = {
  'oauth2.googleapis.com': googleOAuth,
  'www.googleapis.com': youtubeApi,
  'youtubeanalytics.googleapis.com': youtubeAnalyticsApi,
  'open.tiktokapis.com': tiktokApi,
  'open-upload.tiktokapis.com': tiktokUpload,
  'graph.facebook.com': metaApi,
  'graph-video.facebook.com': metaApi,
  'rupload.facebook.com': metaApi,
  'www.linkedin.com': linkedinWww,
  'api.linkedin.com': linkedinApi,
  'api.x.com': xApi,
};

/** A stand-in for fetch that answers as the six platforms would. */
export function fakePlatformHttp(): Http {
  return async (url, init) => {
    const req = readReq(url, init);
    const route = HOSTS[req.url.host];
    return route ? route(req) : notFound(req);
  };
}

export function setStubFault(platform: PublishPlatform, fault: StubFault, opts?: { count?: number; refreshExpiresInSec?: number }): void {
  setFault(platform, fault, opts);
}

export function stubFaults(): Record<string, { fault: StubFault; left: number }> {
  return faultTable();
}

/** Forgets every fault, token, code and upload. */
export function resetStub(): void {
  resetAll();
}

/**
 * Where the platform's consent screen would send the browser back: the
 * redirect_uri with a one-time code and the state. Null unless redirect_uri
 * is an http(s) address ending in /api/social/oauth/<platform>/callback.
 * A `scope` in the query is remembered and granted on the code exchange
 * (otherwise every scope the platform can be asked for is granted).
 */
export function stubAuthorizeRedirect(platform: PublishPlatform, query: { state?: string; redirect_uri?: string; scope?: string }): string | null {
  if (!query.redirect_uri) return null;
  let u: URL;
  try { u = new URL(query.redirect_uri); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (!u.pathname.endsWith(`/api/social/oauth/${platform}/callback`)) return null;
  const code = `${CODE_PREFIX}${platform}-${randomBytes(12).toString('hex')}`;
  if (query.scope) rememberScope(code, query.scope);
  u.searchParams.set('code', code);
  if (query.state !== undefined) u.searchParams.set('state', query.state);
  return u.toString();
}
