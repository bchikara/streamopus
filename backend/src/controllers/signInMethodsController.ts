import { Request, Response } from 'express';
import { logger } from '../utils/logger';
import { AccountRefusal, addPassword, signInMethods, unlinkIdentity } from '../services/linkedIdentities';

/**
 * Settings > Account > Sign-in methods (docs/AUTH_FLOWS.md): list the ways
 * in, unlink a Google/GitHub identity, add a password to an account that has
 * none. Rules in services/linkedIdentities.ts and utils/identityRules.ts.
 */

function refused(res: Response, error: unknown, what: string): void {
  if (error instanceof AccountRefusal) {
    res.status(error.status).json({ success: false, message: error.message, ...error.extra });
    return;
  }
  logger.error(`${what} failed`, error as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Try again.' });
}

export const getSignInMethods = async (req: Request, res: Response) => {
  try {
    const methods = await signInMethods(String(req.user!.userId));
    if (!methods) return res.status(404).json({ success: false, message: 'User not found' });
    res.status(200).json({ success: true, data: methods });
  } catch (error: unknown) {
    refused(res, error, 'Sign-in methods');
  }
};

/** DELETE /api/auth/identities/:provider/:providerId {password?}: re-authentication, never the last way in. */
export const unlinkSignInMethod = async (req: Request, res: Response) => {
  try {
    const body = req.body as { password?: unknown } | undefined;
    const methods = await unlinkIdentity(String(req.user!.userId), req.params.provider, req.params.providerId, body?.password, req.user?.authAt);
    res.status(200).json({ success: true, message: 'Unlinked', data: methods });
  } catch (error: unknown) {
    refused(res, error, 'Unlink');
  }
};

/** POST /api/auth/password {password}: only for accounts without one, after a recent sign-in. */
export const addAccountPassword = async (req: Request, res: Response) => {
  try {
    await addPassword(String(req.user!.userId), String((req.body as { password: string }).password), req.user?.authAt);
    res.status(200).json({ success: true, message: 'Password added. You can now also sign in with your email and password.' });
  } catch (error: unknown) {
    refused(res, error, 'Add password');
  }
};
