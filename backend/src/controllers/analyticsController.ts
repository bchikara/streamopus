import { Request, Response } from 'express';
import User from '../models/User';
import { analyticsOn } from '../services/analytics/provider';
import { trackFromClient } from '../services/analytics/track';
import { forgetFunnelOf } from '../services/analytics/funnel';
import { logger } from '../utils/logger';

/**
 * Product analytics (docs/ANALYTICS.md): the person's "Share product usage"
 * choice and the few events only the browser knows. Events go through Cue's
 * own API to the provider; the browser loads no analytics script and stores
 * nothing for it.
 */

const me = (req: Request): string => String(req.user?.userId);

/** GET /api/analytics/preference: { share, on } (on: analytics is set up on this server). */
export const getPreference = async (req: Request, res: Response): Promise<void> => {
  try {
    const u = await User.findById(me(req)).select('analyticsOptOut').lean<{ analyticsOptOut?: boolean }>();
    if (!u) { res.status(404).json({ success: false, message: 'Account not found' }); return; }
    res.json({ success: true, share: u.analyticsOptOut !== true, on: analyticsOn() });
  } catch (error) {
    logger.error('Load analytics preference failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not load that setting' });
  }
};

/** PUT /api/analytics/preference { share: boolean }. */
export const putPreference = async (req: Request, res: Response): Promise<void> => {
  try {
    const share = (req.body as { share?: unknown } | undefined)?.share;
    if (typeof share !== 'boolean') { res.status(400).json({ success: false, message: 'share must be true or false' }); return; }
    await User.updateOne({ _id: me(req) }, share ? { $unset: { analyticsOptOut: '' } } : { $set: { analyticsOptOut: true } });
    if (!share) await forgetFunnelOf(me(req));
    res.json({ success: true, share, on: analyticsOn() });
  } catch (error) {
    logger.error('Save analytics preference failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not save that setting' });
  }
};

/**
 * POST /api/analytics/events { event, props }: a browser event from the
 * catalogue's client list. A browser sending Global Privacy Control is not
 * measured. 204 whether or not analytics is on, so the page never waits on it.
 */
export const postEvent = (req: Request, res: Response): void => {
  if (req.get('Sec-GPC') === '1') { res.status(204).end(); return; }
  const body = (req.body ?? {}) as { event?: unknown; props?: unknown };
  const refused = trackFromClient(me(req), body.event, body.props);
  if (refused) { res.status(400).json({ success: false, message: refused }); return; }
  res.status(204).end();
};
