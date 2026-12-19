import { asRecord, asString, jsonOf, SocialError, type Http } from './types';
import { googleReason, YT_API } from './youtubeApi';

/**
 * YouTube Live over plain REST (scope youtube.force-ssl): a reusable
 * liveStream gives the ingest address and stream name; each show gets its
 * own liveBroadcast (title, description, privacy, made-for-kids) bound to
 * that stream with auto start and auto stop, so YouTube goes live when the
 * picture arrives and ends when it stops. Ending the show also transitions
 * the broadcast to complete, in case the stream is still arriving.
 *
 * Quota (Google's quota calculator, OWNER-CONFIRM against the project's
 * console): list calls cost 1 unit, insert/bind/transition/delete 50 each.
 * A go-live is a stream list (1), a broadcast insert (50) and a bind (50),
 * plus 50 the first time the reusable stream is made; the end is a list and
 * a transition or delete (51). (Before 2026-12-10 this counted 1 unit a
 * call, which under-counted the shared day.)
 */

export const LIVE_UNITS = { prepare: 101, newStream: 50, end: 51 } as const;
export const YT_TITLE_MAX = 100;
export const YT_DESCRIPTION_MAX = 5000;
/** YouTube's own page on turning live streaming on (first time can take up to 24 hours). */
export const YT_ENABLE_LIVE_HELP = 'https://support.google.com/youtube/answer/2474026';

export type YtPrivacy = 'public' | 'unlisted' | 'private';
export const isYtPrivacy = (v: unknown): v is YtPrivacy => v === 'public' || v === 'unlisted' || v === 'private';

const QUOTA = new Set(['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded', 'userRateLimitExceeded']);

const PLAIN: Record<string, string> = {
  liveStreamingNotEnabled: 'Live streaming is not turned on for this YouTube channel. Turn it on in YouTube Studio; the first time can take up to 24 hours.',
  insufficientLivePermissions: 'This Google account cannot stream on this channel. Use an owner or manager of the channel.',
  livePermissionBlocked: 'YouTube has blocked live streaming on this channel. YouTube Studio says why.',
  invalidTitle: 'YouTube did not accept the title. Keep it under 100 characters, without < or >.',
  invalidDescription: 'YouTube did not accept the description. Keep it under 5,000 characters, without < or >.',
  titleRequired: 'Give the stream a title.',
  invalidScheduledStartTime: 'YouTube did not accept the start time.',
  youtubeSignupRequired: 'This Google account has no YouTube channel yet. Create one on YouTube, then connect again.',
};

/** Reasons that mean YouTube refused Cue's access to live (an account connected for uploads only). */
const SCOPE = new Set(['insufficientPermissions', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT', 'PERMISSION_DENIED']);

export function liveFailure(status: number, body: unknown): SocialError {
  const { reason, message } = googleReason(body);
  if (status === 401) return new SocialError('auth', 'YouTube asked Cue to sign in again.', status, reason);
  if (QUOTA.has(reason)) return new SocialError('quota', "YouTube's daily limit for Cue is used up. Use a stream key today, or try again after midnight Pacific time.", status, reason);
  if (PLAIN[reason]) return new SocialError('fatal', PLAIN[reason], status, reason);
  if (status === 403 && SCOPE.has(reason)) {
    return new SocialError('reconnect', 'Cue needs permission to manage your YouTube live streams. Reconnect YouTube and allow it.', status, 'missing-scope');
  }
  if (status >= 500 || status === 429 || status === 0) return new SocialError('transient', 'YouTube did not answer. Try again in a minute.', status, reason);
  return new SocialError('fatal', message ? `YouTube refused: ${message}` : 'YouTube refused to set up the stream.', status, reason);
}

async function call(http: Http, url: string, init: RequestInit = {}): Promise<{ status: number; body: unknown }> {
  try {
    const res = await http(url, init);
    return { status: res.status, body: await jsonOf(res) };
  } catch {
    throw new SocialError('transient', 'YouTube did not answer. Try again in a minute.');
  }
}

const auth = (token: string, json = false): Record<string, string> => ({ authorization: `Bearer ${token}`, ...(json ? { 'content-type': 'application/json' } : {}) });

/** `backup`: the backup server YouTube names for the stream (same key), when it gives one. */
export interface Ingest { streamId: string; url: string; key: string; backup?: string }

function ingestOf(item: Record<string, unknown>): Ingest | null {
  const info = asRecord(asRecord(item.cdn).ingestionInfo);
  const url = asString(info.ingestionAddress);
  const key = asString(info.streamName);
  const backup = asString(info.backupIngestionAddress);
  return asString(item.id) && url && key ? { streamId: asString(item.id), url, key, ...(backup ? { backup } : {}) } : null;
}

/** The reusable stream Cue made before (liveStreams.list), or a new one (liveStreams.insert). */
export async function ensureStream(http: Http, token: string, knownId?: string): Promise<Ingest & { created: boolean }> {
  if (knownId) {
    const r = await call(http, `${YT_API}/liveStreams?part=id,cdn&id=${encodeURIComponent(knownId)}`, { headers: auth(token) });
    if (r.status !== 200) throw liveFailure(r.status, r.body);
    const items = asRecord(r.body).items;
    const found = ingestOf(asRecord(Array.isArray(items) ? items[0] : undefined));
    if (found) return { ...found, created: false };
  }
  const r = await call(http, `${YT_API}/liveStreams?part=snippet,cdn,contentDetails`, {
    method: 'POST', headers: auth(token, true),
    body: JSON.stringify({ snippet: { title: 'Cue' }, cdn: { ingestionType: 'rtmp', resolution: 'variable', frameRate: 'variable' }, contentDetails: { isReusable: true } }),
  });
  if (r.status !== 200) throw liveFailure(r.status, r.body);
  const made = ingestOf(asRecord(r.body));
  if (!made) throw new SocialError('fatal', 'YouTube did not hand over a stream address. Try again.');
  return { ...made, created: true };
}

export interface BroadcastInput { title: string; description: string; privacy: YtPrivacy; madeForKids: boolean; now?: number }

/** YouTube refuses < and > in titles and descriptions. */
const clean = (s: string, max: number): string => s.replace(/[<>]/g, '').trim().slice(0, max);

/** A new broadcast for this show, bound to the stream, starting and stopping with the picture. */
export async function createBroadcast(http: Http, token: string, streamId: string, x: BroadcastInput): Promise<{ broadcastId: string; watchUrl: string }> {
  const title = clean(x.title, YT_TITLE_MAX) || 'Live on Cue';
  const r = await call(http, `${YT_API}/liveBroadcasts?part=snippet,status,contentDetails`, {
    method: 'POST', headers: auth(token, true),
    body: JSON.stringify({
      snippet: { title, description: clean(x.description, YT_DESCRIPTION_MAX), scheduledStartTime: new Date(x.now ?? Date.now()).toISOString() },
      status: { privacyStatus: x.privacy, selfDeclaredMadeForKids: x.madeForKids },
      contentDetails: { enableAutoStart: true, enableAutoStop: true, enableDvr: true },
    }),
  });
  if (r.status !== 200) throw liveFailure(r.status, r.body);
  const broadcastId = asString(asRecord(r.body).id);
  if (!broadcastId) throw new SocialError('fatal', 'YouTube did not make the broadcast. Try again.');
  const b = await call(http, `${YT_API}/liveBroadcasts/bind?part=id,contentDetails&id=${encodeURIComponent(broadcastId)}&streamId=${encodeURIComponent(streamId)}`, { method: 'POST', headers: auth(token) });
  if (b.status !== 200) throw liveFailure(b.status, b.body);
  return { broadcastId, watchUrl: `https://www.youtube.com/watch?v=${broadcastId}` };
}

/**
 * Ends the broadcast. Live (or testing): transition to complete. Never went
 * live (created/ready): deleted, so the channel is not left with an empty
 * upcoming stream. Already complete or gone: nothing to do (YouTube's auto
 * stop may have got there first). Never deletes one that went live: that
 * is the replay on the channel.
 */
export async function completeBroadcast(http: Http, token: string, broadcastId: string): Promise<'ended' | 'removed' | 'already'> {
  const id = encodeURIComponent(broadcastId);
  const s = await call(http, `${YT_API}/liveBroadcasts?part=status&id=${id}`, { headers: auth(token) });
  if (s.status !== 200) throw liveFailure(s.status, s.body);
  const items = asRecord(s.body).items;
  const life = asString(asRecord(asRecord(Array.isArray(items) ? items[0] : undefined).status).lifeCycleStatus);
  if (!life || life === 'complete' || life === 'revoked') return 'already';
  if (life === 'created' || life === 'ready') {
    const d = await call(http, `${YT_API}/liveBroadcasts?id=${id}`, { method: 'DELETE', headers: auth(token) });
    if (d.status === 204 || d.status === 200 || d.status === 404) return 'removed';
    throw liveFailure(d.status, d.body);
  }
  const r = await call(http, `${YT_API}/liveBroadcasts/transition?part=status&broadcastStatus=complete&id=${id}`, { method: 'POST', headers: auth(token) });
  if (r.status === 200) return 'ended';
  const { reason } = googleReason(r.body);
  if (r.status === 404 || reason === 'redundantTransition' || reason === 'invalidTransition' || reason === 'liveBroadcastNotFound') return 'already';
  throw liveFailure(r.status, r.body);
}
