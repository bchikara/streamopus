import type { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { accountForPublish, fetchHttp, tokenDepsFor } from '../services/social/accounts';
import { isSetUp, notSetUpMessage, socialConfig } from '../services/social/config';
import { endBroadcastsOf } from '../services/social/liveConnect';
import { prepareForSession } from '../services/social/liveSession';
import { twitchCategories } from '../services/social/twitchApi';
import { withToken } from '../services/social/tokens';
import { isSocialError } from '../services/social/types';
import { findSessionRole } from '../services/sessionAccess';
import { listLiveStreams } from '../services/liveStreams';

/**
 * Going live by signing in (stream-oauth-connect), over REST:
 * - POST /api/social/live/prepare {sessionId, items: [{setupId, destinationId}], title, description}
 *   -> {results: [{destinationId, ok, url, streamKey, watchUrl?, note?} | {destinationId, ok: false, message, help?, reconnect?}]}
 * - POST /api/social/live/end {sessionId}: ends the YouTube broadcasts opened for a show that did not go out.
 * - GET /api/social/accounts/:id/twitch-categories?q=: Twitch categories for the setup editor.
 */

const userIdOf = (req: Request): string => String(req.user?.userId);

export const postLivePrepare = async (req: Request, res: Response): Promise<void> => {
  try {
    const r = await prepareForSession(userIdOf(req), req.body);
    if (r.status !== 200) { res.status(r.status).json({ success: false, message: r.message }); return; }
    res.json({ success: true, results: r.results });
  } catch (error) {
    logger.error('Signed-in go-live prepare failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not set up the signed-in destinations. Try again.' });
  }
};

export const postLiveEnd = async (req: Request, res: Response): Promise<void> => {
  try {
    const sessionId = String((req.body as { sessionId?: unknown } | undefined)?.sessionId ?? '');
    const access = await findSessionRole(sessionId, userIdOf(req));
    if (!access || (access.role !== 'host' && access.role !== 'producer')) { res.status(403).json({ success: false, message: 'Only the host or a producer can end the stream.' }); return; }
    const streaming = (await listLiveStreams(sessionId)).some((s) => s.active || s.starting);
    if (streaming) { res.status(409).json({ success: false, message: 'The show is still streaming. End the stream first.' }); return; }
    res.json({ success: true, ended: await endBroadcastsOf(sessionId) });
  } catch (error) {
    logger.error('Ending signed-in broadcasts failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not end the broadcasts. YouTube ends them when the picture stops.' });
  }
};

export const getTwitchCategories = async (req: Request, res: Response): Promise<void> => {
  try {
    const cfg = socialConfig();
    if (!isSetUp(cfg, 'twitch')) { res.status(503).json({ success: false, code: 'not-set-up', message: notSetUpMessage('twitch', 'live') }); return; }
    const acc = await accountForPublish(userIdOf(req), req.params.id);
    if (!acc || acc.platform !== 'twitch') { res.status(404).json({ success: false, message: 'That Twitch account is not connected.' }); return; }
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const categories = await withToken(acc, tokenDepsFor(acc, fetchHttp, cfg), (t) => twitchCategories(fetchHttp, cfg.twitch.clientId, t, q));
    res.json({ success: true, categories });
  } catch (error) {
    if (isSocialError(error)) { res.status(502).json({ success: false, message: error.message }); return; }
    logger.error('Twitch category search failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not search Twitch categories. Try again.' });
  }
};
