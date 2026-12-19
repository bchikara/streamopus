import { asNumber, asRecord, asString, jsonOf, SocialError, type Http } from './types';

/**
 * Meta Graph API plumbing shared by Instagram and Facebook Pages: the
 * version, one call wrapper (token in the Authorization header, never in the
 * address), and Meta's error object turned into a SocialError with plain
 * words. Rate limits (codes 4, 17, 32, 613, 80001-80014) become a quota
 * wait timed from the usage headers Meta sends back.
 *
 * Error codes and subcodes are from developers.facebook.com/docs/graph-api/
 * guides/error-handling and the Instagram content publishing error list as
 * of 2026; the ones marked OWNER-CONFIRM were not checked against a live app.
 */

// OWNER-CONFIRM: pin to the newest Graph API version when the Meta app is created (versions live about two years).
export const GRAPH_VERSION = 'v23.0';
export const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
export const GRAPH_VIDEO = `https://graph-video.facebook.com/${GRAPH_VERSION}`;
export const RUPLOAD = `https://rupload.facebook.com/video-upload/${GRAPH_VERSION}`;

const RATE_CODES = new Set([4, 17, 32, 613]);
const isBucRate = (code: number): boolean => code >= 80001 && code <= 80014;
/** Subcodes of code 190 that no refresh can fix: the person changed their password, removed the app, or the session was cut. */
const DEAD_SESSION = new Set([458, 459, 460, 464, 492]);

/** One quota-type wait: retryPlan reads `retryAt`. */
export function quotaError(message: string, retryAt: Date, status = 0, reason = ''): SocialError {
  return Object.assign(new SocialError('quota', message, status, reason), { retryAt });
}

export interface GraphError { code: number; subcode: number; message: string; userMessage: string; transient: boolean }

export function graphError(body: unknown): GraphError {
  const e = asRecord(asRecord(body).error);
  return {
    code: asNumber(e.code), subcode: asNumber(e.error_subcode), message: asString(e.message),
    userMessage: asString(e.error_user_msg), transient: e.is_transient === true,
  };
}

/**
 * Minutes until Meta lets the app call again, from X-Business-Use-Case-Usage
 * (per Page / Instagram account) and X-App-Usage (per app). Also the highest
 * usage percentage seen, for a warning before the wall is hit.
 */
export function usageFromHeaders(headers: Headers | null | undefined): { percent: number; regainMin: number } {
  let percent = 0;
  let regainMin = 0;
  const take = (u: Record<string, unknown>) => {
    percent = Math.max(percent, asNumber(u.call_count), asNumber(u.total_time), asNumber(u.total_cputime));
    regainMin = Math.max(regainMin, asNumber(u.estimated_time_to_regain_access));
  };
  const parse = (raw: string | null): unknown => { try { return raw ? JSON.parse(raw) as unknown : null; } catch { return null; } };
  take(asRecord(parse(headers?.get('x-app-usage') ?? null)));
  const buc = asRecord(parse(headers?.get('x-business-use-case-usage') ?? null));
  for (const list of Object.values(buc)) if (Array.isArray(list)) for (const u of list) take(asRecord(u));
  return { percent, regainMin };
}

/** Plain words for the publishing errors people actually hit (Instagram subcodes 2207xxx). */
const PLAIN_SUB: Record<number, string> = {
  2207026: 'Instagram did not accept the video format. Use an MP4 export (H.264, AAC).',
  2207001: 'Instagram had a problem on its side. Cue will try again.',
  2207003: 'Instagram could not download the video from Cue in time. Cue will try again.',
  2207020: 'Instagram\'s upload window ran out. Press Try again.',
  2207032: 'Instagram could not finish the upload. Cue will try again.',
  2207042: 'This Instagram account reached its limit of posts from apps for today. Cue will post it when there is room again.',
  2207050: 'This Instagram account is restricted from posting right now.',
  2207052: 'Instagram could not fetch the video from Cue. Cue will try again.',
  2207053: 'Instagram could not process the video. Cue will try again.',
};
// OWNER-CONFIRM: subcodes Meta documents as worth retrying (fetch/processing hiccups).
const TRANSIENT_SUB = new Set([2207001, 2207003, 2207032, 2207052, 2207053]);

export function metaFailure(status: number, body: unknown, headers?: Headers | null, now = Date.now()): SocialError {
  const e = graphError(body);
  const reason = `${e.code}${e.subcode ? `/${e.subcode}` : ''}`;
  if (e.code === 190) {
    if (DEAD_SESSION.has(e.subcode)) return new SocialError('reconnect', 'Cue no longer has access to this account. Reconnect it in Settings > Publishing accounts.', status, reason);
    return new SocialError('auth', 'Meta asked Cue to sign in again.', status, reason);
  }
  if (e.code === 10 || (e.code >= 200 && e.code <= 299)) {
    return new SocialError('reconnect', 'Cue is missing permission to post here. Reconnect it in Settings > Publishing accounts and allow posting.', status, reason);
  }
  if (RATE_CODES.has(e.code) || isBucRate(e.code) || e.subcode === 2207042) {
    const waitMin = Math.max(15, usageFromHeaders(headers).regainMin || (e.subcode === 2207042 ? 60 : 30));
    return quotaError(PLAIN_SUB[e.subcode] ?? 'Meta asked Cue to slow down. Cue will try again a little later.', new Date(now + waitMin * 60_000), status, reason);
  }
  if (e.code === 368) return new SocialError('fatal', 'Meta has blocked this account from posting for now.', status, reason);
  if (TRANSIENT_SUB.has(e.subcode) || e.transient || e.code === 1 || e.code === 2 || status >= 500 || status === 429 || status === 0) {
    return new SocialError('transient', PLAIN_SUB[e.subcode] ?? 'Meta did not answer. Cue will try again.', status, reason);
  }
  const said = PLAIN_SUB[e.subcode] ?? e.userMessage ?? '';
  return new SocialError('fatal', said || (e.message ? `Meta refused: ${e.message}` : 'Meta refused the post.'), status, reason);
}

export interface GraphReply { status: number; body: Record<string, unknown>; headers: Headers | null }

/**
 * One Graph call. `form` sends application/x-www-form-urlencoded, `json` a
 * JSON body. Anything but a 2xx without an error object throws metaFailure.
 */
export async function graph(http: Http, url: string, x: { token?: string; method?: string; form?: Record<string, string>; json?: unknown; headers?: Record<string, string> } = {}): Promise<GraphReply> {
  const headers: Record<string, string> = { ...(x.token ? { authorization: `Bearer ${x.token}` } : {}), ...x.headers };
  let body: string | undefined;
  if (x.form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(x.form).toString(); }
  if (x.json !== undefined) { headers['content-type'] = 'application/json'; body = JSON.stringify(x.json); }
  let res: Response;
  try {
    res = await http(url, { method: x.method ?? (body ? 'POST' : 'GET'), headers, body });
  } catch {
    throw new SocialError('transient', 'Meta did not answer. Cue will try again.');
  }
  const parsed = asRecord(await jsonOf(res));
  if (res.status < 200 || res.status >= 300 || parsed.error) throw metaFailure(res.status, parsed, res.headers);
  return { status: res.status, body: parsed, headers: res.headers };
}
