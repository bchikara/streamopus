import mongoose from 'mongoose';
import User from '../../models/User';
import RefreshToken from '../../models/RefreshToken';
import { cachedSsoRequirement, type DomainRule } from './policy';

/**
 * API keys under "Require SSO" (security sweep 2026-12-17 follow-up). A key
 * is a password that never meets the identity provider, so on a domain that
 * requires single sign-on (GitHub's "authorize the token for SSO"):
 *   - a key is made only while the maker has a live SSO sign-in, and is
 *     marked `sso` (services/developer/apiKeys.ts create and roll);
 *   - a key without that mark stops working for a maker under the rule
 *     (middleware/apiKeyAuth.ts), so keys made before the rule was turned on,
 *     or by a password sign-in, are refused at once without a sweep.
 * The workspace owner is exempt, as with every Require SSO rule (break-glass).
 * Turning the rule off lets unmarked keys work again, as sign-ins do.
 */

type Id = mongoose.Types.ObjectId;

/** The SSO requirement that binds this person, or null (none, or they own the requiring workspace). */
export async function ssoRuleFor(userId: unknown): Promise<DomainRule | null> {
  const id = String(userId ?? '');
  if (!mongoose.Types.ObjectId.isValid(id)) return null;
  const user = await User.findById(id).select('email').lean<{ _id: Id; email?: string }>();
  if (!user?.email) return null;
  const rule = await cachedSsoRequirement(user.email);
  return rule && rule.ownerId !== id ? rule : null;
}

/** Whether the person holds a live sign-in that came through SSO. */
export async function hasSsoSignIn(userId: unknown): Promise<boolean> {
  const id = String(userId ?? '');
  if (!mongoose.Types.ObjectId.isValid(id)) return false;
  return Boolean(await RefreshToken.exists({ userId: id, sso: true, expiresAt: { $gt: new Date() } }));
}

export type KeySsoVerdict = { ok: true; sso: boolean } | { ok: false };

/** At create or roll: refused for a maker under the rule without an SSO sign-in; otherwise the mark to store. */
export async function keyCreateVerdict(userId: string): Promise<KeySsoVerdict> {
  const sso = await hasSsoSignIn(userId);
  if (!(await ssoRuleFor(userId))) return { ok: true, sso };
  return sso ? { ok: true, sso: true } : { ok: false };
}

/** At use: an unmarked key of a maker under the rule is refused. */
export async function keyRefusedBySso(makerId: unknown, keySso: boolean | undefined): Promise<boolean> {
  if (keySso === true) return false;
  return Boolean(await ssoRuleFor(makerId));
}

export const SSO_KEY_MESSAGE = 'Your organization requires single sign-on. Sign in with SSO, then make a new key.';
