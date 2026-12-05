import { Request, Response } from 'express';
import { findSessionRole, roleInSession, type SessionRole } from '../services/sessionAccess';
import { runShowAction, saveSessionBanners } from '../services/showControl';
import { canReadShow, canRunShow, normalizeShow, parseShowAction, type ShowAction } from '../utils/showState';
import { parseBanners } from '../utils/showBanners';
import { onAirShow } from '../services/stageView';
import { logger } from '../utils/logger';

/**
 * The Show panel's REST surface: read the live show state, or run one action
 * (fire a lower third or moment, run the countdown, set the goal or ticker,
 * clean feed). Running it is for the host and producers; anyone in the
 * session may read it.
 */

const callerId = (req: Request): string | undefined => (req.user?.userId ? String(req.user.userId) : undefined);

/** A guest may set only their own banner title; everything else in the show is the crew's. */
const ownTitle = (action: ShowAction, caller: string | undefined): boolean => action.type === 'title' && Boolean(caller) && action.userId === caller;

const canSaveBanners = (role: SessionRole): boolean => role === 'host' || role === 'producer';

export const getShow = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await findSessionRole(String(req.params.id), callerId(req));
    if (!access || !canReadShow(access.role)) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    const show = normalizeShow(access.session.show);
    // Guests get the show as viewers see it (services/stageView.ts): no prepared text, no people's banner titles.
    // A guest gets their own banner title back (studio leftovers #1: they set it themselves), never anyone else's.
    const caller = callerId(req);
    res.json({ success: true, show: canRunShow(access.role) ? show : onAirShow(show), yourTitle: caller ? show.titles[caller] ?? '' : '', serverNow: Date.now() });
  } catch (error) {
    logger.error('GET /api/sessions/:id/show failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not read the show' });
  }
};

export const postShowAction = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await findSessionRole(String(req.params.id), callerId(req));
    if (!access) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    const parsed = parseShowAction(req.body);
    if (!canRunShow(access.role) && !(parsed.ok && ownTitle(parsed.action, callerId(req)))) {
      res.status(403).json({ success: false, message: 'Only the host or a producer can run the show' });
      return;
    }
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }
    if (parsed.action.type === 'title' && !roleInSession(access.session, parsed.action.userId)) {
      res.status(400).json({ success: false, message: 'That person is not in this show.' });
      return;
    }
    const out = await runShowAction(String(access.session._id), parsed.action);
    if (!out.ok) {
      res.status(out.status).json({ success: false, message: out.message });
      return;
    }
    const caller = callerId(req);
    res.json({ success: true, show: canRunShow(access.role) ? out.show : onAirShow(out.show, out.serverNow), yourTitle: caller ? out.show.titles[caller] ?? '' : '', serverNow: out.serverNow });
  } catch (error) {
    logger.error('POST /api/sessions/:id/show failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not update the show' });
  }
};

/** PUT /api/sessions/:id/show/banners: the saved banner list of the setup this show uses (host and producers). */
export const putShowBanners = async (req: Request, res: Response): Promise<void> => {
  try {
    const access = await findSessionRole(String(req.params.id), callerId(req));
    if (!access) {
      res.status(404).json({ success: false, message: 'Session not found' });
      return;
    }
    if (!canSaveBanners(access.role)) {
      res.status(403).json({ success: false, message: 'Only the host or a producer can change the banners' });
      return;
    }
    const parsed = parseBanners(req.body);
    if (!parsed.ok) {
      res.status(400).json({ success: false, message: parsed.message });
      return;
    }
    const setupId = access.session.live?.setupId ? String(access.session.live.setupId) : undefined;
    const out = await saveSessionBanners(String(access.session._id), String(access.session.userId), setupId, parsed.banners);
    if (!out.ok) {
      res.status(out.status).json({ success: false, message: out.message });
      return;
    }
    res.json({ success: true, banners: out.banners });
  } catch (error) {
    logger.error('PUT /api/sessions/:id/show/banners failed', { error: (error as Error).message });
    res.status(500).json({ success: false, message: 'Could not save the banners' });
  }
};
