import type { Request, Response } from 'express';
import { env } from '../config/env';
import { fakeBroadcasts, resetStub, setStubFault, setStubMetaFollowers, stubAuthorizeRedirect, stubCaptions, stubFaults, type StubFault } from '../services/social/stub/fakePlatforms';
import { isPublishPlatform } from '../services/social/types';

/**
 * TEST ONLY: the fake platforms' sign-in page and fault switch, mounted only
 * when SOCIAL_STUB is on, which config/env.ts never allows in production.
 * The sign-in page sends the browser straight back to Cue's own callback
 * (the address must be one of Cue's callbacks, so it can redirect nowhere
 * else). The fault switch makes the next platform calls answer like an
 * expired or revoked sign-in, a passing outage, or a policy refusal.
 */

const FAULTS: readonly StubFault[] = ['none', 'expired', 'revoked', 'transient', 'policy'];

/** GET /api/social/stub/authorize/:platform?state=&redirect_uri= */
export const stubAuthorize = (req: Request, res: Response): void => {
  const platform = req.params.platform;
  if (!env.SOCIAL_STUB || !isPublishPlatform(platform)) { res.status(404).end(); return; }
  const redirect = typeof req.query.redirect_uri === 'string' ? req.query.redirect_uri : '';
  // Only back to this same API's own callback, never another host.
  let sameHost = false;
  try { sameHost = new URL(redirect).host === req.get('host'); } catch { sameHost = false; }
  const to = sameHost ? stubAuthorizeRedirect(platform, { state: typeof req.query.state === 'string' ? req.query.state : undefined, redirect_uri: redirect }) : null;
  if (!to) { res.status(400).json({ success: false, message: 'Not a Cue callback address.' }); return; }
  res.redirect(302, to);
};

/** POST /api/social/stub/fault {platform, fault, count?, refreshExpiresInSec?} or {reset: true}; GET answers the current faults. */
export const stubFault = (req: Request, res: Response): void => {
  if (!env.SOCIAL_STUB) { res.status(404).end(); return; }
  if (req.method === 'GET') { res.json({ success: true, faults: stubFaults() }); return; }
  const b = (req.body ?? {}) as { platform?: unknown; fault?: unknown; count?: unknown; refreshExpiresInSec?: unknown; reset?: unknown };
  if (b.reset === true) { resetStub(); res.json({ success: true, faults: stubFaults() }); return; }
  if (!isPublishPlatform(b.platform) || !FAULTS.includes(b.fault as StubFault)) { res.status(400).json({ success: false, message: 'platform and fault are required' }); return; }
  const count = typeof b.count === 'number' && b.count > 0 ? Math.min(20, Math.floor(b.count)) : undefined;
  const refreshExpiresInSec = typeof b.refreshExpiresInSec === 'number' && b.refreshExpiresInSec > 0 ? Math.floor(b.refreshExpiresInSec) : undefined;
  setStubFault(b.platform, b.fault as StubFault, { count, refreshExpiresInSec });
  res.json({ success: true, faults: stubFaults() });
};

/** GET /api/social/stub/broadcasts: what the fake YouTube channel holds (scheduled listings, e2e). */
export const stubBroadcasts = (_req: Request, res: Response): void => {
  if (!env.SOCIAL_STUB) { res.status(404).end(); return; }
  res.json({ success: true, broadcasts: fakeBroadcasts() });
};

/** GET /api/social/stub/captions?videoId=: the caption tracks the fake YouTube took (language, name, the SRT). */
export const stubCaptionList = (req: Request, res: Response): void => {
  if (!env.SOCIAL_STUB) { res.status(404).end(); return; }
  const videoId = typeof req.query.videoId === 'string' ? req.query.videoId : undefined;
  res.json({ success: true, captions: stubCaptions(videoId) });
};

/** POST /api/social/stub/meta-followers {count}: followers of the fake Instagram account and Page (the 100-follower privacy floor in e2e). */
export const stubMetaFollowers = (req: Request, res: Response): void => {
  if (!env.SOCIAL_STUB) { res.status(404).end(); return; }
  const count = Number((req.body as { count?: unknown } | undefined)?.count);
  if (!Number.isInteger(count) || count < 0) { res.status(400).json({ success: false, message: 'count is required' }); return; }
  setStubMetaFollowers(count);
  res.json({ success: true, count });
};
