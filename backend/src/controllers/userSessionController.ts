import { Request, Response } from 'express';
import User from '../models/User';
import { logger } from '../utils/logger';
import { bumpTokenVersion } from '../services/tokenVersion';
import { findAccountByEmail } from '../services/accountLookup';
import { RESEND_SENT } from '../utils/authRules';
import { sendFreshVerification } from './authController';
import { refreshSignIn, endSignIn, endAllSignIns, clearSignInCookies } from '../services/signInSession';
import { endViewAs, viewAsOfRequest } from '../services/admin/viewAs';
import { twoStepOn, workspacesRequiring } from '../services/twoStep/enrolled';

/** A new verification link, at most 5 an hour per mailbox; the same answer whether or not the address has an account. */
export const resendVerification = async (req: Request, res: Response) => {
  const sent = { success: true, message: RESEND_SENT };
  try {
    const { email, redirect } = req.body as { email?: unknown; redirect?: unknown };
    if (typeof email !== 'string' || !email) return res.status(400).json({ success: false, message: 'Email is required' });

    const user = await findAccountByEmail(email, '+emailVerificationToken +emailVerificationExpires +emailVerificationRedirect');
    if (!user || user.emailVerified || user.provider !== 'local') return res.status(200).json(sent);

    // A new link keeps the page they were heading to: the one sent now, else the one kept with the old link.
    await sendFreshVerification(user, redirect ?? user.emailVerificationRedirect);
    res.status(200).json(sent);
  } catch (error: unknown) {
    logger.error('Resend verification error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to resend verification email' });
  }
};

export const logout = async (req: Request, res: Response) => {
  try {
    await endSignIn(req, res);
    res.status(200).json({ success: true, message: 'Logged out successfully' });
  } catch (error: unknown) {
    logger.error('Logout error', error as Error);
    res.status(500).json({ success: false, message: 'Logout failed' });
  }
};

/**
 * Sign out of every device: raise the account's token version so every
 * existing sign-in (other browsers, a stolen token) stops working at once,
 * this one included.
 */
export const logoutEverywhere = async (req: Request, res: Response) => {
  try {
    await bumpTokenVersion(String(req.user!.userId));
    await endAllSignIns(String(req.user!.userId));
    clearSignInCookies(res);
    res.status(200).json({ success: true, message: 'Signed out on every device' });
  } catch (error: unknown) {
    logger.error('Logout everywhere error', error as Error);
    res.status(500).json({ success: false, message: 'Could not sign you out everywhere' });
  }
};

/**
 * Renews a sign-in: trades the refresh cookie for a new 15-minute access
 * token and a new refresh token (services/signInSession). No access token is
 * needed, since the point is that it has expired.
 */
export const refresh = async (req: Request, res: Response) => {
  try {
    const result = await refreshSignIn(req, res);
    if (!result.ok) {
      clearSignInCookies(res);
      return res.status(401).json({ success: false, message: 'Please sign in again.' });
    }
    res.status(200).json({ success: true, data: { accessToken: result.accessToken } });
  } catch (error: unknown) {
    logger.error('Refresh sign-in error', error as Error);
    res.status(500).json({ success: false, message: 'Could not renew your sign-in' });
  }
};

export const getCurrentUser = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const user = await User.findById(userId).select('+password +pendingEmail');

    if (!user) return res.status(404).json({ success: false, message: 'User not found' });
    // Two-step on, and the workspaces whose rule requires it (the app's banner sends them to Settings).
    const [twoStepEnabled, requiredBy] = await Promise.all([twoStepOn(String(user._id)), workspacesRequiring(String(user._id))]);

    res.status(200).json({
      success: true,
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          picture: user.picture,
          emailVerified: user.emailVerified,
          provider: user.provider,
          /** Deleting the account or changing its email asks for this password (else a recent sign-in). */
          hasPassword: Boolean(user.password),
          pendingEmail: user.pendingEmail ?? null,
          useCase: user.useCase,
          teamSize: user.teamSize,
          createdAt: user.createdAt,
          twoStep: { enabled: twoStepEnabled, requiredBy },
        },
      },
    });
  } catch (error: unknown) {
    logger.error('Get current user error', error as Error);
    res.status(500).json({ success: false, message: 'Failed to get user information' });
  }
};

/**
 * GET /api/auth/view-as: whether this browser is in a staff "view as"
 * session (services/admin/viewAs.ts), for the banner. Reads the cookie only.
 */
export const getViewAs = async (req: Request, res: Response) => {
  try {
    const v = viewAsOfRequest(req);
    if (!v) return res.json({ success: true, viewAs: null });
    const [user, staff] = await Promise.all([
      User.findById(v.userId).select('name email').lean<{ name?: string; email?: string }>(),
      User.findById(v.staffId).select('name').lean<{ name?: string }>(),
    ]);
    res.json({ success: true, viewAs: { userId: v.userId, name: user?.name ?? '', email: user?.email ?? '', staff: staff?.name ?? 'Cue staff', until: v.until } });
  } catch (error) {
    logger.error('View-as status failed', error as Error);
    res.status(500).json({ success: false, message: 'Something went wrong' });
  }
};

/** POST /api/auth/view-as/end: logged; the browser then refreshes back to the staff member's own sign-in. */
export const postViewAsEnd = async (req: Request, res: Response) => {
  try {
    const ended = await endViewAs(req, res);
    res.json({ success: true, ended });
  } catch (error) {
    logger.error('View-as end failed', error as Error);
    res.status(500).json({ success: false, message: 'Something went wrong' });
  }
};
