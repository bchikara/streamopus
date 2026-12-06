import type { ISocialAccount } from '../../models/SocialAccount';
import type { ISocialPost } from '../../models/SocialPost';
import { mongoQuotaStore } from './quotaStore';
import { pacificDay } from './quota';
import { withToken } from './tokens';
import { jsonOf, SocialError, type Http } from './types';
import { googleReason, YT_API } from './youtubeApi';
import type { StepDeps } from './platformSteps';

/**
 * Taking a published post down on the platform (the AI activity log's undo,
 * services/aiActivity/undo.ts), one function per platform whose API allows
 * it, hung on its adapter as `remove`:
 *   YouTube  DELETE youtube/v3/videos?id=  (videos.delete, 50 quota units)
 *   X        DELETE /2/tweets/:id          (the first post of a thread)
 * Instagram and TikTok have no delete in their publishing APIs, and
 * LinkedIn and Facebook are not wired yet; those adapters have no `remove`
 * and the log says to delete the post on the platform.
 * A post already gone on the platform (404) counts as removed.
 */

export const YT_DELETE_UNITS = 50;

async function send(http: Http, url: string, token: string, platform: string): Promise<{ status: number; body: unknown }> {
  try {
    const res = await http(url, { method: 'DELETE', headers: { authorization: `Bearer ${token}` } });
    return { status: res.status, body: res.status === 204 ? null : await jsonOf(res) };
  } catch {
    throw new SocialError('transient', `${platform} did not answer. Try again in a minute.`);
  }
}

function refusal(platform: string, status: number, detail: string): SocialError {
  if (status === 401) return new SocialError('auth', `${platform} asked Cue to sign in again.`, status);
  if (status === 429 || status >= 500) return new SocialError('transient', `${platform} did not answer. Try again in a minute.`, status);
  return new SocialError('fatal', detail ? `${platform} refused: ${detail}` : `${platform} did not let Cue delete it. Delete it on ${platform}.`, status);
}

export async function removeYoutube(post: ISocialPost, acc: ISocialAccount, deps: StepDeps): Promise<void> {
  const id = post.platformPostId || post.remoteId;
  if (!id) throw new SocialError('fatal', 'Cue does not know this video on YouTube. Delete it on YouTube.');
  const r = await withToken(acc, deps.tokens, async (t) => {
    const out = await send(deps.http, `${YT_API}/videos?id=${encodeURIComponent(id)}`, t, 'YouTube');
    if (out.status === 401) throw refusal('YouTube', 401, '');
    return out;
  });
  await mongoQuotaStore.add(pacificDay(Date.now()), YT_DELETE_UNITS);
  if (r.status === 204 || r.status === 200 || r.status === 404) return;
  throw refusal('YouTube', r.status, googleReason(r.body).message);
}

export async function removeX(post: ISocialPost, acc: ISocialAccount, deps: StepDeps): Promise<void> {
  const id = post.platformPostId;
  if (!id) throw new SocialError('fatal', 'Cue does not know this post on X. Delete it on X.');
  const r = await withToken(acc, deps.tokens, async (t) => {
    const out = await send(deps.http, `https://api.x.com/2/tweets/${encodeURIComponent(id)}`, t, 'X');
    if (out.status === 401) throw refusal('X', 401, '');
    return out;
  });
  if (r.status === 200 || r.status === 404) return;
  throw refusal('X', r.status, '');
}
