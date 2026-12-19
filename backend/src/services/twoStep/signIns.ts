import mongoose from 'mongoose';
import type { Request, Response } from 'express';
import RefreshToken from '../../models/RefreshToken';
import { SignInEvent, type ISignInEvent } from '../../models/TwoFactor';
import { env } from '../../config/env';
import { countryOf } from '../../utils/apiKeyRules';
import { deviceLabel } from '../../utils/deviceLabel';
import type { SignInMethod } from '../../utils/twoStepRules';
import { logger } from '../../utils/logger';
import { familyOfRequest } from '../signInSession';
import { deviceIdOf, sha } from './cookies';
import { sendNewSignIn } from './notify';
import { auditForUser } from '../audit/auditLog';

/**
 * Recent sign-ins (Settings > Sign-in & security), Google's "Your devices"
 * and GitHub's sessions list: device, rough place (the country the edge
 * reports, never an address), time, how, and whether it is still signed in;
 * any one can be signed out. A sign-in from a device or country the account
 * has never used sends the new_sign_in email (not the very first sign-in).
 */

type Id = mongoose.Types.ObjectId;
const KEEP_MS = 180 * 24 * 60 * 60 * 1000;
const LIST = 20;

const METHOD_WORDS: Record<SignInMethod, string> = { password: 'Password', 'email-link': 'Email link', google: 'Google', github: 'GitHub', sso: 'Single sign-on' };
const regionNames = (() => { try { return new Intl.DisplayNames(['en'], { type: 'region' }); } catch { return null; } })();
export const placeOf = (country: string | null | undefined): string => (country ? regionNames?.of(country) ?? country : 'Unknown location');

export async function recordSignIn(req: Request, res: Response, userId: string, method: SignInMethod, family: string, twoStep: boolean): Promise<void> {
  try {
    const uid = new mongoose.Types.ObjectId(userId);
    const deviceHash = sha(deviceIdOf(req, res));
    const country = countryOf(req.headers[env.API_COUNTRY_HEADER]);
    const device = deviceLabel(req.headers['user-agent']);
    const [anyBefore, sameDevice, sameCountry] = await Promise.all([
      SignInEvent.exists({ userId: uid }),
      SignInEvent.exists({ userId: uid, deviceHash }),
      country ? SignInEvent.exists({ userId: uid, country }) : Promise.resolve(true),
    ]);
    const now = new Date();
    await SignInEvent.create({ userId: uid, at: now, method, device, country, deviceHash, family, twoStep, expiresAt: new Date(now.getTime() + KEEP_MS) });
    auditForUser(userId, 'account.signed_in', twoStep ? `${METHOD_WORDS[method]} and code` : METHOD_WORDS[method]);
    if (anyBefore && (!sameDevice || !sameCountry)) {
      const how = twoStep ? `${METHOD_WORDS[method]} and code` : METHOD_WORDS[method];
      void sendNewSignIn(userId, { device, place: placeOf(country), when: `${now.toISOString().slice(0, 16).replace('T', ' ')} UTC`, method: how });
    }
  } catch (error) {
    logger.warn('Could not note the sign-in', { error: (error as Error).message });
  }
}

export interface SignInRow { id: string; at: string; device: string; place: string; method: SignInMethod; twoStep: boolean; current: boolean; active: boolean }

export async function listSignIns(req: Request, userId: string): Promise<SignInRow[]> {
  const uid = new mongoose.Types.ObjectId(userId);
  const [rows, mine] = await Promise.all([
    SignInEvent.find({ userId: uid }).sort({ at: -1 }).limit(LIST).lean<ISignInEvent[]>(),
    familyOfRequest(req),
  ]);
  const families = [...new Set(rows.map((r) => r.family))];
  const live = new Set((await RefreshToken.find({ userId: uid, family: { $in: families }, usedAt: { $exists: false }, expiresAt: { $gt: new Date() } }).select('family').lean<Array<{ family: string }>>()).map((r) => r.family));
  return rows.map((r) => ({
    id: String(r._id), at: r.at.toISOString(), device: r.device, place: placeOf(r.country), method: r.method, twoStep: r.twoStep,
    current: Boolean(mine) && r.family === mine, active: live.has(r.family),
  }));
}

/** Signs out one sign-in from the list (its refresh family; its 15-minute access token runs out by itself). */
export async function endOneSignIn(userId: string, eventId: string): Promise<boolean> {
  if (!mongoose.Types.ObjectId.isValid(eventId)) return false;
  const ev = await SignInEvent.findOne({ _id: new mongoose.Types.ObjectId(eventId), userId: new mongoose.Types.ObjectId(userId) }).select('family').lean<{ _id: Id; family: string }>();
  if (!ev) return false;
  await RefreshToken.deleteMany({ userId: new mongoose.Types.ObjectId(userId), family: ev.family });
  return true;
}

export async function dropSignInHistory(userId: string): Promise<void> {
  if (mongoose.Types.ObjectId.isValid(userId)) await SignInEvent.deleteMany({ userId: new mongoose.Types.ObjectId(userId) });
}
