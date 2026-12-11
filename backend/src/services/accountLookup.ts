import { hashPassword, verifyPassword } from './passwordHash';
import User, { IUser } from '../models/User';
import { emailLookupKeys, reauthVerdict, type ReauthVerdict } from '../utils/authRules';

/**
 * Finds the account for an address: the exact lowercased form first, then the
 * Gmail-dot/+tag-stripped form older accounts were stored under
 * (utils/authRules emailLookupKeys).
 */
export async function findAccountByEmail(email: string, select = ''): Promise<IUser | null> {
  const keys = emailLookupKeys(email);
  for (const key of keys) {
    const user = await User.findOne({ email: key }).select(select);
    if (user) return user;
  }
  return null;
}

/** Any account (any address form) already uses this email. */
export async function emailInUse(email: string): Promise<boolean> {
  return Boolean(await User.exists({ email: { $in: emailLookupKeys(email) } }));
}

let dummyHash: Promise<string> | null = null;

/** Costs one bcrypt compare like a real wrong password, so a missing account answers in the same time. */
export async function burnPasswordCompare(password: string): Promise<void> {
  dummyHash ??= hashPassword('timing-equaliser-not-a-password');
  await verifyPassword(password, await dummyHash);
}

/**
 * Re-authentication for account deletion and email change: the password when
 * the account has one, else a sign-in within the last 10 minutes.
 */
export async function reauthenticate(userId: string, password: unknown, authAtMs: number | undefined): Promise<ReauthVerdict | null> {
  const user = await User.findById(userId).select('+password');
  if (!user) return null;
  const hasPassword = Boolean(user.password);
  const passwordOk = hasPassword && typeof password === 'string' && password.length > 0 && (await user.comparePassword(password));
  return reauthVerdict({ hasPassword, passwordOk, authAtMs, now: Date.now() });
}

export const REAUTH_MESSAGES: Record<'password' | 'recent-sign-in', string> = {
  password: 'That password is not right.',
  'recent-sign-in': 'For your safety, sign in again, then try this within 10 minutes.',
};
