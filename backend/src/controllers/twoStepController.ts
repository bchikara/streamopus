import type { Request, Response } from 'express';
import User from '../models/User';
import { SignInEvent } from '../models/TwoFactor';
import { logger } from '../utils/logger';
import { bumpTokenVersion } from '../services/tokenVersion';
import { endAllSignIns, familyOfRequest, persistOfRequest, ssoOfRequest, startSignInFamily } from '../services/signInSession';
import {
  TwoStepError, beginSetup, disableTwoStep, enableTwoStep, forgetDevices, regenerateRecovery, setAlwaysAsk, twoStepStatus,
} from '../services/twoStep/factor';
import { pendingChallenge, verifyChallenge } from '../services/twoStep/gate';
import { sendTwoStepChanged } from '../services/twoStep/notify';
import { endOneSignIn, listSignIns } from '../services/twoStep/signIns';

/**
 * Two-step sign-in and recent sign-ins over REST (routes/authRoutes.ts):
 *   GET    /api/auth/two-step                 status
 *   POST   /api/auth/two-step/setup           new secret + otpauth link (sudo)
 *   POST   /api/auth/two-step/enable {code}   turn on: recovery codes once, other devices signed out
 *   POST   /api/auth/two-step/disable {code}  turn off (sudo; refused while a workspace requires it)
 *   POST   /api/auth/two-step/recovery-codes {code}  a new set (sudo)
 *   PATCH  /api/auth/two-step {alwaysAsk, code?}   turning it off needs a code
 *   DELETE /api/auth/two-step/devices         forget remembered devices
 *   GET    /api/auth/two-step/pending         a sign-in waiting for its code (public)
 *   POST   /api/auth/two-step/verify {code, rememberDevice}  finish that sign-in (public, rate limited)
 *   GET    /api/auth/sign-ins                 recent sign-ins
 *   DELETE /api/auth/sign-ins/:id             sign that one out
 */

const me = (req: Request): string => String(req.user?.userId);

function fail(res: Response, error: unknown, what: string): void {
  if (error instanceof TwoStepError) { res.status(error.status).json({ success: false, code: error.code, message: error.message }); return; }
  logger.error(`${what} failed`, error as Error);
  res.status(500).json({ success: false, message: `Could not ${what}. Try again.` });
}

const handle = (what: string, fn: (req: Request, res: Response) => Promise<void>) => async (req: Request, res: Response): Promise<void> => {
  try { await fn(req, res); } catch (error) { fail(res, error, what); }
};

export const getTwoStep = handle('load two-step sign-in', async (req, res) => {
  res.json({ success: true, twoStep: await twoStepStatus(me(req)) });
});

export const postSetup = handle('start two-step setup', async (req, res) => {
  const user = await User.findById(me(req)).select('email');
  if (!user) throw new TwoStepError(404, 'Account not found');
  res.json({ success: true, ...(await beginSetup(me(req), user.email)) });
});

/**
 * Turning two-step on ends every other sign-in (GitHub does the same): the
 * account's token version goes up, every refresh token goes, and this
 * browser gets a fresh sign-in under the new version.
 */
export const postEnable = handle('turn on two-step sign-in', async (req, res) => {
  const userId = me(req);
  const codes = await enableTwoStep(userId, (req.body as { code?: unknown })?.code);
  const [oldFamily, persist, sso] = await Promise.all([familyOfRequest(req), persistOfRequest(req), ssoOfRequest(req, userId)]);
  await bumpTokenVersion(userId);
  await endAllSignIns(userId);
  const user = await User.findById(userId);
  let accessToken: string | undefined;
  if (user) {
    const fresh = await startSignInFamily(res, user, { remember: persist, sso });
    accessToken = fresh.accessToken;
    if (oldFamily) await SignInEvent.updateMany({ userId: user._id, family: oldFamily }, { $set: { family: fresh.family, twoStep: true } });
  }
  void sendTwoStepChanged(userId, 'on');
  res.json({ success: true, recoveryCodes: codes, accessToken, twoStep: await twoStepStatus(userId) });
});

export const postDisable = handle('turn off two-step sign-in', async (req, res) => {
  await disableTwoStep(me(req), (req.body as { code?: unknown })?.code);
  void sendTwoStepChanged(me(req), 'off');
  res.json({ success: true, twoStep: await twoStepStatus(me(req)) });
});

export const postRecoveryCodes = handle('make new recovery codes', async (req, res) => {
  const codes = await regenerateRecovery(me(req), (req.body as { code?: unknown })?.code);
  void sendTwoStepChanged(me(req), 'recovery-new');
  res.json({ success: true, recoveryCodes: codes, twoStep: await twoStepStatus(me(req)) });
});

export const patchTwoStep = handle('change two-step sign-in', async (req, res) => {
  const body = (req.body ?? {}) as { alwaysAsk?: unknown; code?: unknown };
  const { lowered } = await setAlwaysAsk(me(req), body.alwaysAsk, body.code);
  if (lowered) void sendTwoStepChanged(me(req), 'ask-off');
  res.json({ success: true, twoStep: await twoStepStatus(me(req)) });
});

export const deleteDevices = handle('forget remembered devices', async (req, res) => {
  const forgotten = await forgetDevices(me(req));
  res.json({ success: true, forgotten, twoStep: await twoStepStatus(me(req)) });
});

export const getPending = handle('check the sign-in', async (req, res) => {
  res.json({ success: true, ...(await pendingChallenge(req)) });
});

export const postVerify = handle('check the code', async (req, res) => {
  const answer = await verifyChallenge(req, res);
  res.status(answer.status).json(answer.body);
});

export const getSignIns = handle('load recent sign-ins', async (req, res) => {
  res.json({ success: true, signIns: await listSignIns(req, me(req)) });
});

export const deleteSignIn = handle('sign that device out', async (req, res) => {
  const ok = await endOneSignIn(me(req), String(req.params.id));
  if (!ok) { res.status(404).json({ success: false, message: 'That sign-in was not found.' }); return; }
  res.json({ success: true });
});
