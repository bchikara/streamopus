import type { NextFunction, Request, Response } from 'express';
import User from '../models/User';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import { sudoPasswordLimiter } from './rateLimit';
import { SUDO_COOKIE, SUDO_MESSAGES, SUDO_PATH, SUDO_WINDOW_MS, sudoPass, sudoPassValid, sudoVerdict } from '../utils/sudoRules';

/**
 * Sudo mode before Settings > Developer mints a secret: a new or rolled API
 * key, a new webhook endpoint (its signing secret) or a rolled secret.
 * GitHub's sudo mode: the action itself answers 403 `reauth` and the dialog
 * asks for the password in place, then the request is sent again with
 * `password`; a correct one sets a 10-minute pass so the next action does
 * not ask again. Google/GitHub-only accounts pass when they signed in within
 * 10 minutes, else they are asked to sign in again. Enforced here, on the
 * server; the screen only reacts to the answer. Rules: utils/sudoRules.ts.
 */

const sameSite = () => (env.NODE_ENV === 'production' ? 'strict' : 'none') as 'strict' | 'none';

async function checkSudo(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = String(req.user?.userId ?? '');
    const now = Date.now();
    const user = await User.findById(userId).select('+password');
    if (!user) { res.status(404).json({ success: false, message: 'User not found' }); return; }
    const password = (req.body as { password?: unknown } | undefined)?.password;
    const passwordGiven = typeof password === 'string' && password.length > 0;
    const hasPassword = Boolean(user.password);
    const passwordOk = hasPassword && passwordGiven && (await user.comparePassword(password as string));
    const passValid = sudoPassValid((req.cookies as Record<string, unknown> | undefined)?.[SUDO_COOKIE], userId, now, env.JWT_SECRET);
    const v = sudoVerdict({ hasPassword, passwordGiven, passwordOk, passValid, authAtMs: req.user?.authAt, now });
    if (!v.ok) {
      res.status(403).json({ success: false, code: 'reauth', reauth: v.reason, message: SUDO_MESSAGES[v.reason] });
      return;
    }
    // The password is never handed on to the handler (nothing downstream may log or keep it).
    if (req.body && typeof req.body === 'object') delete (req.body as { password?: unknown }).password;
    if (v.grant) res.cookie(SUDO_COOKIE, sudoPass(userId, now, env.JWT_SECRET), { httpOnly: true, secure: true, sameSite: sameSite(), path: SUDO_PATH, maxAge: SUDO_WINDOW_MS });
    next();
  } catch (error) {
    logger.error('Sudo check failed', error as Error);
    res.status(500).json({ success: false, message: 'Could not confirm it is you. Try again.' });
  }
}

/** The route chain: password tries limited (10 an hour), then the check. */
export const requireSudo = [sudoPasswordLimiter, checkSudo];
