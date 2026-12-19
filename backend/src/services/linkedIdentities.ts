import { viewingAs } from '../startup/readOnlyGuard';
import { hashPassword } from './passwordHash';
import User, { IUser } from '../models/User';
import { reauthenticate, REAUTH_MESSAGES } from './accountLookup';
import { addressIsManaged, MANAGED_ADDRESS_MESSAGE } from './sso/managedAddress';
import { sendPasswordAddedEmail, sendSignInMethodRemovedEmail } from './authEmails';
import { identitiesOf, needsMigration, unlinkVerdict, type LinkedIdentity } from '../utils/identityRules';
import type { SocialProvider } from '../utils/authRules';

/**
 * The account's ways in (docs/AUTH_FLOWS.md "Linked sign-in methods"): the
 * Google/GitHub identities on `User.identities` and the password. Accounts
 * from before the list keep their single `provider`/`providerId` pair until
 * this module first touches them (lazy migration).
 */

export class AccountRefusal extends Error {
  constructor(readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) { super(message); }
}

/** The account an identity already belongs to: on the list, or the pre-list single pair. */
export async function findAccountByIdentity(provider: SocialProvider, providerId: string, select = ''): Promise<IUser | null> {
  const listed = await User.findOne({ identities: { $elemMatch: { provider, providerId } } }).select(select);
  if (listed) return listed;
  return User.findOne({ provider, providerId }).select(select);
}

/** Writes the old single pair into the list (once); the account keeps `provider` as how it was made. */
export async function migrateIdentities(user: IUser): Promise<LinkedIdentity[]> {
  const list = identitiesOf(user);
  // A staff "view as" read shows the list without writing it; the person's own next read migrates it.
  if (!needsMigration(user) || viewingAs()) return list;
  await User.updateOne({ _id: user._id }, { $set: { identities: list }, $unset: { providerId: 1 } });
  user.identities = list;
  user.providerId = undefined;
  return list;
}

/** Adds an identity unless it is already there (a repeat sign-in must not duplicate it). */
export async function addIdentity(user: IUser, identity: LinkedIdentity): Promise<void> {
  const list = await migrateIdentities(user);
  if (list.some((i) => i.provider === identity.provider && i.providerId === identity.providerId)) return;
  await User.updateOne(
    { _id: user._id, identities: { $not: { $elemMatch: { provider: identity.provider, providerId: identity.providerId } } } },
    { $push: { identities: identity } },
  );
  user.identities = [...list, identity];
}

export interface SignInMethods {
  password: boolean;
  identities: Array<{ provider: SocialProvider; providerId: string; email: string | null; linkedAt: Date }>;
}

export async function signInMethods(userId: string): Promise<SignInMethods | null> {
  const user = await User.findById(userId).select('+password');
  if (!user || user.provider === 'guest') return null;
  const list = await migrateIdentities(user);
  return {
    password: Boolean(user.password),
    identities: list.map((i) => ({ provider: i.provider, providerId: i.providerId, email: i.email ?? null, linkedAt: i.linkedAt })),
  };
}

async function requireReauth(userId: string, password: unknown, authAt: number | undefined): Promise<void> {
  const verdict = await reauthenticate(userId, password, authAt);
  if (!verdict) throw new AccountRefusal(404, 'User not found');
  if (!verdict.ok) throw new AccountRefusal(403, REAUTH_MESSAGES[verdict.reason], { reauth: verdict.reason });
}

/**
 * Removes a Google/GitHub identity after re-authentication. Never the last
 * way in: the write only applies while the account still has a password or
 * another identity, so two unlinks at once cannot strand it.
 */
export async function unlinkIdentity(userId: string, provider: unknown, providerId: unknown, password: unknown, authAt: number | undefined): Promise<SignInMethods> {
  await requireReauth(userId, password, authAt);
  const user = await User.findById(userId).select('+password');
  if (!user || user.provider === 'guest') throw new AccountRefusal(404, 'User not found');
  const list = await migrateIdentities(user);
  const hasPassword = Boolean(user.password);
  const verdict = unlinkVerdict(list, hasPassword, provider, providerId);
  if (!verdict.ok) throw new AccountRefusal(verdict.status, verdict.message, { reason: verdict.reason });
  const keepsAWayIn = hasPassword ? { password: { $exists: true, $nin: [null, ''] } } : { 'identities.1': { $exists: true } };
  const done = await User.updateOne(
    { _id: user._id, ...keepsAWayIn },
    { $pull: { identities: { provider, providerId } } },
  );
  if (done.modifiedCount !== 1) throw new AccountRefusal(409, 'Your sign-in methods changed meanwhile. Reload and try again.');
  const removed = list.find((i) => i.provider === provider && i.providerId === providerId);
  if (removed) void sendSignInMethodRemovedEmail(user.email, user.name, removed.provider);
  return { password: hasPassword, identities: verdict.remaining.map((i) => ({ provider: i.provider, providerId: i.providerId, email: i.email ?? null, linkedAt: i.linkedAt })) };
}

/**
 * Gives a Google/GitHub-only account a password. Needs a sign-in in the last
 * 10 minutes (there is no password to type), applies only while the account
 * still has none, and emails the owner.
 */
export async function addPassword(userId: string, password: string, authAt: number | undefined): Promise<void> {
  const user = await User.findById(userId).select('+password');
  if (!user || user.provider === 'guest') throw new AccountRefusal(404, 'User not found');
  if (user.password) throw new AccountRefusal(409, 'Your account already has a password. Change it with an emailed link.');
  // A password is a way in that skips the workspace's single sign-on (security review 2026-12-17).
  if (await addressIsManaged(user)) throw new AccountRefusal(409, MANAGED_ADDRESS_MESSAGE, { code: 'managed' });
  await requireReauth(userId, undefined, authAt);
  const hash = await hashPassword(password);
  const done = await User.updateOne(
    { _id: user._id, $or: [{ password: { $exists: false } }, { password: null }, { password: '' }] },
    { $set: { password: hash } },
  );
  if (done.modifiedCount !== 1) throw new AccountRefusal(409, 'Your account already has a password. Change it with an emailed link.');
  void sendPasswordAddedEmail(user.email, user.name);
}
