import mongoose from 'mongoose';
import { TwoFactor, TrustedDevice, TwoStepChallenge, type ITwoFactor } from '../../models/TwoFactor';
import { open, seal } from '../../utils/secretBox';
import {
  cleanCode, cleanRecoveryCode, findRecovery, matchTotp, newRecoveryCodes, newTotpSecret, otpauthUrl, recoveryHash,
} from '../../utils/totp';
import { failureVerdict, PENDING_MS, TWO_STEP_MESSAGES } from '../../utils/twoStepRules';
import { forgetTwoStep, workspacesRequiring, type RuleWorkspace } from './enrolled';

/**
 * The second factor itself: setup (secret shown once as a QR code and text,
 * confirmed with a code from the app), recovery codes, checking a code
 * (constant time, one use per step, a lockout per account), turning off, and
 * the staff reset. GitHub's and Google's setup order: scan, confirm a code,
 * then save the recovery codes before anything else.
 */

type Id = mongoose.Types.ObjectId;
const BOX = 'platform-tokens' as const;

export class TwoStepError extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

const oid = (userId: string): Id => {
  if (!mongoose.Types.ObjectId.isValid(userId)) throw new TwoStepError(404, 'Account not found');
  return new mongoose.Types.ObjectId(userId);
};

export interface TwoStepStatus {
  enabled: boolean;
  enabledAt: string | null;
  recoveryLeft: number;
  alwaysAsk: boolean;
  rememberedDevices: number;
  requiredBy: RuleWorkspace[];
}

export async function twoStepStatus(userId: string): Promise<TwoStepStatus> {
  const uid = oid(userId);
  const [doc, devices, requiredBy] = await Promise.all([
    TwoFactor.findOne({ userId: uid }).select('+recovery enabledAt alwaysAsk').lean<ITwoFactor>(),
    TrustedDevice.countDocuments({ userId: uid, expiresAt: { $gt: new Date() } }),
    workspacesRequiring(userId),
  ]);
  const enabled = Boolean(doc?.enabledAt);
  return {
    enabled, enabledAt: doc?.enabledAt ? doc.enabledAt.toISOString() : null,
    recoveryLeft: enabled ? (doc?.recovery ?? []).filter((r) => !r.usedAt).length : 0,
    alwaysAsk: Boolean(doc?.alwaysAsk), rememberedDevices: enabled ? devices : 0, requiredBy,
  };
}

/** Starts (or restarts) setup: a new secret, kept sealed as pending for 30 minutes. */
export async function beginSetup(userId: string, email: string): Promise<{ secret: string; uri: string }> {
  const uid = oid(userId);
  const had = await TwoFactor.findOne({ userId: uid }).select('enabledAt').lean<ITwoFactor>();
  if (had?.enabledAt) throw new TwoStepError(409, 'Two-step sign-in is already on.', 'already-on');
  const secret = newTotpSecret();
  await TwoFactor.updateOne({ userId: uid }, { $set: { pendingSecret: seal(secret, BOX), pendingAt: new Date() } }, { upsert: true });
  return { secret, uri: otpauthUrl(secret, email) };
}

async function noteFailure(id: Id, f: ITwoFactor['failures'], now: number): Promise<void> {
  if (failureVerdict(f, now).fresh) await TwoFactor.updateOne({ _id: id }, { $set: { failures: { count: 1, since: new Date(now) } } });
  else await TwoFactor.updateOne({ _id: id }, { $inc: { 'failures.count': 1 } });
}

const hashes = (codes: string[]) => codes.map((c) => ({ hash: recoveryHash(c), usedAt: null }));

/** Confirms setup with a code from the app; returns the 10 recovery codes (shown once). */
export async function enableTwoStep(userId: string, rawCode: unknown, now = Date.now()): Promise<string[]> {
  const uid = oid(userId);
  const doc = await TwoFactor.findOne({ userId: uid }).select('+pendingSecret pendingAt enabledAt failures').lean<ITwoFactor>();
  if (doc?.enabledAt) throw new TwoStepError(409, 'Two-step sign-in is already on.', 'already-on');
  if (!doc?.pendingSecret || !doc.pendingAt || now - doc.pendingAt.getTime() > PENDING_MS) {
    throw new TwoStepError(409, 'This setup ran out. Start again to get a new code.', 'setup-expired');
  }
  if (failureVerdict(doc.failures, now).locked) throw new TwoStepError(429, TWO_STEP_MESSAGES.locked, 'locked');
  const code = cleanCode(rawCode);
  const step = code ? matchTotp(open(doc.pendingSecret, BOX), code, now, null) : null;
  if (step === null) {
    await noteFailure(doc._id, doc.failures, now);
    throw new TwoStepError(400, TWO_STEP_MESSAGES.wrong, 'wrong-code');
  }
  const codes = newRecoveryCodes();
  const done = await TwoFactor.updateOne(
    { _id: doc._id, enabledAt: null, pendingSecret: doc.pendingSecret },
    { $set: { secret: doc.pendingSecret, enabledAt: new Date(now), pendingAt: null, lastStep: step, recovery: hashes(codes), failures: { count: 0, since: null } }, $unset: { pendingSecret: 1 } },
  );
  if (!done.modifiedCount) throw new TwoStepError(409, 'Two-step sign-in changed in another tab. Reload and try again.', 'stale');
  forgetTwoStep(userId);
  return codes;
}

export type CodeResult = { ok: true; via: 'totp' | 'recovery'; recoveryLeft: number } | { ok: false; locked: boolean };

async function useTotp(doc: ITwoFactor, code: string, now: number): Promise<boolean> {
  const step = matchTotp(open(doc.secret as string, BOX), code, now, doc.lastStep);
  if (step === null) return false;
  // One use per step, even when two requests race: only a later step than the one stored wins.
  const won = await TwoFactor.updateOne(
    { _id: doc._id, $or: [{ lastStep: null }, { lastStep: { $lt: step } }] },
    { $set: { lastStep: step, failures: { count: 0, since: null } } },
  );
  return won.modifiedCount === 1;
}

async function useRecovery(doc: ITwoFactor, code: string, now: number): Promise<boolean> {
  const hash = recoveryHash(code);
  if (findRecovery(doc.recovery ?? [], hash) < 0) return false;
  const won = await TwoFactor.updateOne(
    { _id: doc._id, recovery: { $elemMatch: { hash, usedAt: null } } },
    { $set: { 'recovery.$.usedAt': new Date(now), failures: { count: 0, since: null } } },
  );
  return won.modifiedCount === 1;
}

/** Checks a code (6 digits) or, when allowed, a recovery code against an account with two-step on. */
export async function checkCode(userId: string, raw: unknown, opts: { allowRecovery: boolean }, now = Date.now()): Promise<CodeResult> {
  const doc = await TwoFactor.findOne({ userId: oid(userId) }).select('+secret +recovery enabledAt lastStep failures').lean<ITwoFactor>();
  if (!doc?.enabledAt || !doc.secret) return { ok: false, locked: false };
  if (failureVerdict(doc.failures, now).locked) return { ok: false, locked: true };
  const totp = cleanCode(raw);
  const recovery = !totp && opts.allowRecovery ? cleanRecoveryCode(raw) : null;
  const ok = totp ? await useTotp(doc, totp, now) : recovery ? await useRecovery(doc, recovery, now) : false;
  if (!ok) {
    await noteFailure(doc._id, doc.failures, now);
    return { ok: false, locked: false };
  }
  const left = (doc.recovery ?? []).filter((r) => !r.usedAt).length - (recovery ? 1 : 0);
  return { ok: true, via: recovery ? 'recovery' : 'totp', recoveryLeft: Math.max(0, left) };
}

/** A code is required for every change once on; throws the right refusal. */
export async function requireCode(userId: string, raw: unknown): Promise<CodeResult & { ok: true }> {
  const r = await checkCode(userId, raw, { allowRecovery: true });
  if (r.ok) return r;
  if (r.locked) throw new TwoStepError(429, TWO_STEP_MESSAGES.locked, 'locked');
  throw new TwoStepError(400, TWO_STEP_MESSAGES.wrong, 'wrong-code');
}

export async function disableTwoStep(userId: string, raw: unknown): Promise<void> {
  if ((await workspacesRequiring(userId)).length) throw new TwoStepError(409, TWO_STEP_MESSAGES.required, 'required');
  await requireCode(userId, raw);
  await removeFactor(userId);
}

export async function regenerateRecovery(userId: string, raw: unknown): Promise<string[]> {
  await requireCode(userId, raw);
  const codes = newRecoveryCodes();
  await TwoFactor.updateOne({ userId: oid(userId), enabledAt: { $ne: null } }, { $set: { recovery: hashes(codes) } });
  return codes;
}

/**
 * "Ask after Google or GitHub sign-in". Turning it off lowers protection, so
 * it needs a current code (or recovery code), like turning two-step off;
 * turning it on does not. Returns whether protection was lowered.
 */
export async function setAlwaysAsk(userId: string, on: unknown, code?: unknown): Promise<{ lowered: boolean }> {
  if (typeof on !== 'boolean') throw new TwoStepError(400, 'Say whether to always ask.');
  const doc = await TwoFactor.findOne({ userId: oid(userId), enabledAt: { $ne: null } }).select('alwaysAsk').lean<ITwoFactor>();
  if (!doc) throw new TwoStepError(409, 'Turn on two-step sign-in first.', 'off');
  const lowered = Boolean(doc.alwaysAsk) && !on;
  if (lowered) await requireCode(userId, code);
  await TwoFactor.updateOne({ _id: doc._id }, { $set: { alwaysAsk: on } });
  return { lowered };
}

export async function forgetDevices(userId: string): Promise<number> {
  return (await TrustedDevice.deleteMany({ userId: oid(userId) })).deletedCount ?? 0;
}

/** Turning off and the staff reset: the factor, remembered devices and waiting sign-ins go. */
export async function removeFactor(userId: string): Promise<boolean> {
  const uid = oid(userId);
  const r = await TwoFactor.deleteOne({ userId: uid });
  await Promise.all([TrustedDevice.deleteMany({ userId: uid }), TwoStepChallenge.deleteMany({ userId: uid })]);
  forgetTwoStep(userId);
  return (r.deletedCount ?? 0) > 0;
}

/** The fields the sign-in gate reads. */
export async function factorForGate(userId: string): Promise<{ enabled: boolean; alwaysAsk: boolean }> {
  const doc = await TwoFactor.findOne({ userId: oid(userId) }).select('enabledAt alwaysAsk').lean<ITwoFactor>();
  return { enabled: Boolean(doc?.enabledAt), alwaysAsk: Boolean(doc?.alwaysAsk) };
}
