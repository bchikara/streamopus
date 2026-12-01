import type { Request, Response } from 'express';
import { env } from '../config/env';
import { isAlertSourcePlatform, type AlertSourcePlatform } from '../models/AlertSourceConnection';
import { logger } from '../utils/logger';
import { socialConfig } from '../services/social/config';
import {
  disconnectSource, kofiHook, linkYouTube, listSources, saveToken, setEnabled,
} from '../services/alerts/sources/connections';
import { isHookId, kofiTokenMatches, mapKofi, parseKofiBody } from '../services/alerts/sources/kofi';
import { AlertSourceError, finishTwitchConnect, startTwitchConnect } from '../services/alerts/sources/twitchConnect';
import { alertSourceRunner } from '../services/alerts/sources/wiring';

/**
 * Settings > Alert sources over REST (services/alerts/sources/). Everything
 * but the Twitch return and the Ko-fi webhook is behind sign-in and acts on
 * the caller's own sources. A change reaches a stream that is already live
 * at once (the runner re-reads the host's sources).
 */

const userIdOf = (req: Request): string => String(req.user?.userId);
const BIND_COOKIE = 'cue_alert_bind';
const BIND_PATH = '/api/alert-sources/oauth';
const requestBase = (req: Request): string => `${req.protocol}://${req.get('host') ?? ''}`;

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof AlertSourceError) { res.status(error.status).json({ success: false, code: error.code || undefined, message: error.message }); return; }
  logger.error(`${what} failed`, error as Error);
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
}

function platformParam(req: Request, res: Response): AlertSourcePlatform | null {
  const p = req.params.platform;
  if (isAlertSourcePlatform(p)) return p;
  res.status(404).json({ success: false, message: 'Unknown alert source' });
  return null;
}

const refresh = (userId: string): void => { void alertSourceRunner().refreshHost(userId).catch(() => undefined); };

async function sendList(req: Request, res: Response): Promise<void> {
  const userId = userIdOf(req);
  res.json({ success: true, sources: await listSources(userId, requestBase(req), alertSourceRunner().statusForHost(userId)) });
}

/** GET /api/alert-sources */
export const getSources = async (req: Request, res: Response): Promise<void> => {
  try { await sendList(req, res); } catch (error) { fail(res, error, 'load alert sources'); }
};

/** POST /api/alert-sources/twitch/connect -> {url}; the browser goes there. */
export const connectTwitch = async (req: Request, res: Response): Promise<void> => {
  try {
    const { url, bind } = await startTwitchConnect(userIdOf(req), requestBase(req));
    res.cookie(BIND_COOKIE, bind, { httpOnly: true, secure: true, sameSite: env.NODE_ENV === 'production' ? 'lax' : 'none', maxAge: 10 * 60_000, path: BIND_PATH });
    res.json({ success: true, url });
  } catch (error) { fail(res, error, 'start connecting Twitch'); }
};

/** GET /api/alert-sources/oauth/twitch/callback (no sign-in: state and cookie say who it is). */
export const twitchCallback = async (req: Request, res: Response): Promise<void> => {
  const back = `${socialConfig().frontendUrl}/dashboard/settings?s=alerts`;
  const q = { code: typeof req.query.code === 'string' ? req.query.code : undefined, state: typeof req.query.state === 'string' ? req.query.state : undefined, error: typeof req.query.error === 'string' ? req.query.error : undefined };
  const bind = (req.cookies as Record<string, string> | undefined)?.[BIND_COOKIE];
  res.clearCookie(BIND_COOKIE, { path: BIND_PATH });
  try {
    const r = await finishTwitchConnect(q, bind);
    if (r.ok) refresh(r.userId);
    res.redirect(302, r.ok ? `${back}&connected=twitch&name=${encodeURIComponent(r.name)}` : `${back}&platform=twitch&error=${encodeURIComponent(r.message)}`);
  } catch (error) {
    logger.error('Twitch alert OAuth return failed', error as Error);
    res.redirect(302, `${back}&platform=twitch&error=${encodeURIComponent('Twitch was not connected. Try again.')}`);
  }
};

/** PUT /api/alert-sources/:platform/token {token} (Streamlabs, StreamElements, Ko-fi). */
export const putToken = async (req: Request, res: Response): Promise<void> => {
  const platform = platformParam(req, res);
  if (!platform) return;
  try {
    await saveToken(userIdOf(req), platform, (req.body as { token?: unknown } | undefined)?.token);
    refresh(userIdOf(req));
    await sendList(req, res);
  } catch (error) { fail(res, error, 'save the token'); }
};

/** POST /api/alert-sources/youtube/link {accountId?}: read the live chat of a connected YouTube channel. */
export const linkYouTubeSource = async (req: Request, res: Response): Promise<void> => {
  try {
    await linkYouTube(userIdOf(req), (req.body as { accountId?: unknown } | undefined)?.accountId);
    refresh(userIdOf(req));
    await sendList(req, res);
  } catch (error) { fail(res, error, 'use your YouTube channel'); }
};

/** PATCH /api/alert-sources/:platform {enabled} */
export const patchSource = async (req: Request, res: Response): Promise<void> => {
  const platform = platformParam(req, res);
  if (!platform) return;
  const enabled = (req.body as { enabled?: unknown } | undefined)?.enabled;
  if (typeof enabled !== 'boolean') { res.status(400).json({ success: false, message: 'enabled must be true or false' }); return; }
  try {
    if (!(await setEnabled(userIdOf(req), platform, enabled))) { res.status(404).json({ success: false, message: 'That source is not connected.' }); return; }
    refresh(userIdOf(req));
    await sendList(req, res);
  } catch (error) { fail(res, error, 'change the source'); }
};

/** DELETE /api/alert-sources/:platform */
export const deleteSource = async (req: Request, res: Response): Promise<void> => {
  const platform = platformParam(req, res);
  if (!platform) return;
  try {
    if (!(await disconnectSource(userIdOf(req), platform))) { res.status(404).json({ success: false, message: 'That source is not connected.' }); return; }
    refresh(userIdOf(req));
    await sendList(req, res);
  } catch (error) { fail(res, error, 'disconnect the source'); }
};

/**
 * POST /api/alert-sources/hooks/kofi/:hookId (public; Ko-fi's form POST).
 * 401 on a wrong verification token; 200 for everything else so Ko-fi does
 * not resend a payment that simply arrived while the host was not live.
 */
export const kofiWebhook = async (req: Request, res: Response): Promise<void> => {
  try {
    const hookId = req.params.hookId;
    const payload = parseKofiBody(req.body);
    const hook = isHookId(hookId) ? await kofiHook(hookId) : null;
    if (!hook || !payload || !kofiTokenMatches(hook.token, payload.token)) { res.status(401).json({ success: false }); return; }
    const raw = hook.enabled ? mapKofi(payload.data) : null;
    if (raw) alertSourceRunner().deliver(hook.userId, 'kofi', raw);
    res.status(200).json({ success: true });
  } catch (error) {
    logger.error('Ko-fi webhook failed', error as Error);
    res.status(500).json({ success: false });
  }
};
