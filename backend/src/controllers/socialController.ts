import type { Request, Response } from 'express';
import { auditInCurrent, auditInWorkspace } from '../services/audit/auditLog';
import { disconnectImpact } from '../services/social/disconnectImpact';
import { bestTimesFor } from '../services/social/bestTimes';
import { logger } from '../utils/logger';
import { env } from '../config/env';
import { alertSourceRunner } from '../services/alerts/sources/wiring';
import { isSetUp, platformStatus, socialConfig } from '../services/social/config';
import {
  accountForPublish, connectPurposes, disconnectAccount, fetchHttp, finishConnect, listAccounts, NotSetUpError, startConnect, tokenDepsFor,
} from '../services/social/accounts';
import { createPosts, editPost, listPosts, postFor, postView, PostError, deletePostToTrash, retryPost } from '../services/social/posts';
import { SocialPost } from '../models/SocialPost';
import { versionAfterChange } from '../services/docVersions';
import { postRef, postSnapshot } from '../services/docSnapshots';
import { getSchedule, saveSchedule, ScheduleError } from '../services/social/postingSchedule';
import { listSources } from '../services/social/sourceList';
import { platforms as platformRegistry } from '../services/social/platformRegistry';
import { draftFor, isShort, resolveSource } from '../services/social/sources';
import { captionChoices } from '../services/social/youtubeCaptions';
import { youtubeQuota } from '../services/social/quotaStore';
import { YT_CATEGORIES } from '../services/social/postRules';
import { META_LIMITS } from '../services/social/metaRules';
import { FB_REELS_PER_DAY, IG_POSTS_PER_DAY } from '../services/social/metaQuota';
import { creatorInfo } from '../services/social/tiktokApi';
import { withToken } from '../services/social/tokens';
import { isSocialError, isSocialPlatform, type SocialPlatform } from '../services/social/types';
import { releaseHeldPosts } from '../services/social/reconnectRelease';
import { accountHealth } from '../services/social/accountHealth';
import { takeMusicRisk } from '../services/musicFilter';
import { COPYRIGHT_REMINDER } from '../utils/musicFilter';

/**
 * Publishing to YouTube, TikTok, Instagram and Facebook Pages over REST (services/social/). Everything
 * but the OAuth return is behind sign-in. A platform without credentials on
 * this server answers 503 code 'not-set-up' with a calm sentence.
 */

const userIdOf = (req: Request): string => String(req.user?.userId);
/** The browser-binding cookie of every connect (Publishing accounts, Live sources, and Twitch for Alert sources). */
export const BIND_COOKIE = 'cue_social_bind';
export const BIND_PATH = '/api/social/oauth';
export const setBindCookie = (res: Response, bind: string): void => {
  // Lax: the cookie must come back on the platform's top-level redirect to the API.
  res.cookie(BIND_COOKIE, bind, { httpOnly: true, secure: true, sameSite: env.NODE_ENV === 'production' ? 'lax' : 'none', maxAge: 10 * 60_000, path: BIND_PATH });
};

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof NotSetUpError) { res.status(503).json({ success: false, code: 'not-set-up', message: error.message }); return; }
  if (error instanceof ScheduleError) { res.status(error.status).json({ success: false, message: error.message }); return; }
  if (error instanceof PostError) { res.status(error.status).json({ success: false, code: error.code || undefined, message: error.message }); return; }
  if (isSocialError(error)) { res.status(error.status === 403 ? 403 : 502).json({ success: false, message: error.message }); return; }
  logger.error(`${what} failed`, error as Error);
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
}

function platformParam(req: Request, res: Response): SocialPlatform | null {
  const p = req.params.platform;
  if (isSocialPlatform(p)) return p;
  res.status(404).json({ success: false, message: 'Unknown platform' });
  return null;
}

/** GET /api/social/platforms: set up or not, review state, YouTube's quota today, LinkedIn's Company Page posting. */
export const getPlatforms = async (_req: Request, res: Response): Promise<void> => {
  try {
    const cfg = socialConfig();
    const quota = isSetUp(cfg, 'youtube') ? await youtubeQuota() : null;
    res.json({
      success: true,
      platforms: {
        youtube: { ...platformStatus(cfg, 'youtube'), quota },
        tiktok: platformStatus(cfg, 'tiktok'),
        instagram: { ...platformStatus(cfg, 'instagram'), postsPerDay: IG_POSTS_PER_DAY },
        facebook: { ...platformStatus(cfg, 'facebook'), reelsPerDay: FB_REELS_PER_DAY },
        linkedin: { ...platformStatus(cfg, 'linkedin'), orgPosting: cfg.linkedin.orgPosting },
        x: platformStatus(cfg, 'x'),
        twitch: platformStatus(cfg, 'twitch'),
      },
      categories: YT_CATEGORIES,
      metaLimits: META_LIMITS,
      // Every platform with its state here (ready / not-set-up / not-available) and the limits the composer checks live.
      available: platformRegistry.info(cfg),
    });
  } catch (error) { fail(res, error, 'load publishing'); }
};

export const getAccounts = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, ...(await listAccounts(userIdOf(req))) });
  } catch (error) { fail(res, error, 'load connected accounts'); }
};

/** POST /api/social/accounts/:platform/connect {purpose?: 'publish'|'live'|[...]} -> {url}; the browser goes there. */
export const connectAccount = async (req: Request, res: Response): Promise<void> => {
  const platform = platformParam(req, res);
  if (!platform) return;
  try {
    // `purpose` (one or a list; sign in to go live) or `purposes` (the Engager's allow-comments link).
    // `back: 'publish'`: a one-click reconnect from the Publish banner comes back there.
    const body = (req.body ?? {}) as { purpose?: unknown; purposes?: unknown; back?: unknown };
    const purposes = connectPurposes(platform, body.purposes ?? body.purpose);
    const { url, bind } = await startConnect(userIdOf(req), platform, `${req.protocol}://${req.get('host') ?? ''}`, socialConfig(), purposes, body.back === 'publish' ? 'publish' : undefined);
    setBindCookie(res, bind);
    res.json({ success: true, url });
  } catch (error) { fail(res, error, 'start connecting'); }
};

/** GET /api/social/oauth/:platform/callback (no sign-in: the state and the cookie say who it is). */
export const oauthCallback = async (req: Request, res: Response): Promise<void> => {
  const platform = platformParam(req, res);
  if (!platform) return;
  const settings = `${socialConfig().frontendUrl}/dashboard/settings`;
  let back = `${settings}?s=connected`;
  const q = { code: typeof req.query.code === 'string' ? req.query.code : undefined, state: typeof req.query.state === 'string' ? req.query.state : undefined, error: typeof req.query.error === 'string' ? req.query.error : undefined };
  const bind = (req.cookies as Record<string, string> | undefined)?.[BIND_COOKIE];
  res.clearCookie(BIND_COOKIE, { path: BIND_PATH });
  try {
    const r = await finishConnect(platform, q, bind);
    if (r.ok && r.userId && r.workspaceId) auditInWorkspace(r.userId, r.workspaceId, 'connection.added', { kind: 'connection', id: platform, name: `${platform}: ${r.name}` }, (r.purposes ?? []).join(', ') || undefined);
    if (r.back === 'publish') {
      // Publish shows only fixed lines for fixed codes; the platform's free text never travels in the address.
      res.redirect(302, `${socialConfig().frontendUrl}/dashboard/publish?s=reconnected&platform=${platform}&result=${r.ok ? 'ok' : r.code ?? 'failed'}`);
      if (r.ok) void releaseHeldPosts(r.workspaceId).catch((e: Error) => logger.warn('Held posts not released', { error: e.message }));
      return;
    }
    // Posts held while the account could not be reached go out now (or at their own time).
    if (r.ok) void releaseHeldPosts(r.workspaceId).catch((e: Error) => logger.warn('Held posts not released', { error: e.message }));
    // A Twitch connect for alerts started in Settings > Alert sources: back there, and a live stream starts listening at once.
    if (r.ok && r.purposes?.includes('alerts')) {
      back = `${settings}?s=alerts`;
      if (r.userId) void alertSourceRunner().refreshHost(r.userId).catch(() => undefined);
    }
    res.redirect(302, r.ok ? `${back}&connected=${platform}&name=${encodeURIComponent(r.name)}` : `${back}&platform=${platform}&error=${encodeURIComponent(r.message)}`);
  } catch (error) {
    logger.error('Social OAuth return failed', error as Error);
    res.redirect(302, `${back}&platform=${platform}&error=${encodeURIComponent('The account was not connected. Try again.')}`);
  }
};

/** GET /api/social/health: per account whether posting works, needs a reconnect, or will soon, and the posts it affects. */
export const getHealth = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, accounts: await accountHealth(userIdOf(req)) });
  } catch (error) { fail(res, error, 'check publishing accounts'); }
};

export const deleteAccount = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!(await disconnectAccount(userIdOf(req), req.params.id))) { res.status(404).json({ success: false, message: 'That account is not connected.' }); return; }
    auditInCurrent(userIdOf(req), 'connection.removed', { kind: 'connection', id: req.params.id, name: 'a publishing account' });
    res.json({ success: true });
  } catch (error) { fail(res, error, 'disconnect the account'); }
};

/** GET /api/social/accounts/:id/disconnect-impact: what stops working if it is disconnected, for the confirm. */
export const getDisconnectImpact = async (req: Request, res: Response): Promise<void> => {
  try {
    const impact = await disconnectImpact(userIdOf(req), req.params.id);
    if (!impact) { res.status(404).json({ success: false, message: 'That account is not connected.' }); return; }
    res.json({ success: true, impact });
  } catch (error) { fail(res, error, 'check what disconnecting stops'); }
};

/** GET /api/social/accounts/:id/creator-info: what this TikTok creator may post (privacy choices, switches, longest video). */
export const getCreatorInfo = async (req: Request, res: Response): Promise<void> => {
  try {
    const acc = await accountForPublish(userIdOf(req), req.params.id);
    if (!acc || acc.platform !== 'tiktok') { res.status(404).json({ success: false, message: 'That TikTok account is not connected.' }); return; }
    if (!isSetUp(socialConfig(), 'tiktok')) throw new NotSetUpError('tiktok');
    const info = await withToken(acc, tokenDepsFor(acc), (t) => creatorInfo(fetchHttp, t));
    res.json({ success: true, info, audited: socialConfig().tiktok.audited });
  } catch (error) { fail(res, error, 'ask TikTok about this account'); }
};

/** GET /api/social/compose?kind=export|clip&id=&aspect=: what the composer starts from. */
export const getCompose = async (req: Request, res: Response): Promise<void> => {
  try {
    const found = await resolveSource(userIdOf(req), { kind: req.query.kind, id: req.query.id, aspect: req.query.aspect });
    if (!found.ok) { res.status(found.status).json({ success: false, message: found.message }); return; }
    const s = found.src;
    const [draft, music] = await Promise.all([draftFor(s), takeMusicRisk(String(s.recordingId))]);
    // A reminder before publishing when the take may hold music (utils/musicFilter.ts); not a copyright check.
    const copyright = music.remind ? COPYRIGHT_REMINDER : null;
    res.json({
      success: true,
      source: { kind: s.kind, id: s.id, name: s.name, aspect: s.aspect, durationSec: s.durationSec, sizeBytes: s.size, hasThumbnail: Boolean(s.thumbnailKey), chapters: s.chapters.length, short: isShort(s), aiGenerated: s.aiGenerated, copyright },
      draft,
      captions: await captionChoices(s),
    });
  } catch (error) { fail(res, error, 'open the composer'); }
};

export const postPosts = async (req: Request, res: Response): Promise<void> => {
  try {
    res.status(201).json({ success: true, posts: await createPosts(userIdOf(req), req.body) });
  } catch (error) { fail(res, error, 'publish'); }
};

export const getPosts = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, posts: await listPosts(userIdOf(req), req.query) });
  } catch (error) { fail(res, error, 'load posts'); }
};

export const getPost = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, post: postView(await postFor(userIdOf(req), req.params.id, false), userIdOf(req)) });
  } catch (error) { fail(res, error, 'load the post'); }
};

/** PATCH /api/social/posts/:id {fields?, when?, scheduledAt?}: edit or move a post that has not started. */
export const patchPost = async (req: Request, res: Response): Promise<void> => {
  try {
    const userId = userIdOf(req);
    const was = await postFor(userId, req.params.id, true);
    const before = postSnapshot(was);
    const post = await editPost(userId, req.params.id, req.body);
    // Version history (services/docVersions.ts): the words and time as they were, and as they are now.
    const now = await SocialPost.findById(was._id);
    if (now) void versionAfterChange(postRef(now), before, postSnapshot(now), userId);
    res.json({ success: true, post });
  } catch (error) { fail(res, error, 'change the post'); }
};

/** GET /api/social/schedule: the workspace's queue posting times and the next free one. */
export const getPostingSchedule = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, schedule: await getSchedule(userIdOf(req)) });
  } catch (error) { fail(res, error, 'load posting times'); }
};

/** GET /api/social/best-times?tz=: best posting times per platform from the workspace's own results, else typical ones (services/social/bestTimes.ts). */
export const getBestTimes = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, ...(await bestTimesFor(userIdOf(req), req.query.tz)) });
  } catch (error) { fail(res, error, 'load the best times'); }
};

/** PUT /api/social/schedule {timeZone, slots: [{day, minute}]}. */
export const putPostingSchedule = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, schedule: await saveSchedule(userIdOf(req), req.body) });
  } catch (error) { fail(res, error, 'save posting times'); }
};

/** GET /api/social/sources: finished exports and clips "New post" can start from. */
export const getSources = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, sources: await listSources(userIdOf(req)) });
  } catch (error) { fail(res, error, 'load videos'); }
};

export const deletePost = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await deletePostToTrash(userIdOf(req), req.params.id);
    if (result === 'trashed') auditInCurrent(userIdOf(req), 'post.deleted', { kind: 'post', id: req.params.id, name: 'a post' });
    res.json({ success: true, result, ...(result === 'trashed' ? { trashed: { kind: 'post', id: req.params.id } } : {}) });
  } catch (error) { fail(res, error, 'cancel the post'); }
};

export const postRetry = async (req: Request, res: Response): Promise<void> => {
  try {
    res.json({ success: true, post: await retryPost(userIdOf(req), req.params.id) });
  } catch (error) { fail(res, error, 'try again'); }
};
