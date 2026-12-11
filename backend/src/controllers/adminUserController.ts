import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import User from '../models/User';
import { logger } from '../utils/logger';
import { staffAudit, auditLog } from '../services/trust/audit';
import { searchUsers, userDetail } from '../services/admin/users';
import { AdminRefusal, changeSubscription, refundLatest, setComp } from '../services/admin/plan';
import { startViewAs } from '../services/admin/viewAs';
import { isSuspendReason, suspendAccount, unsuspendAccount } from '../services/trust/suspension';
import { isStaff } from '../services/support/supportStaff';
import { bumpTokenVersion } from '../services/tokenVersion';
import { endAllSignIns } from '../services/signInSession';
import { sendFreshVerification } from './authController';
import { isStripeError } from '../services/billing/billingAccount';
import { removeFactor } from '../services/twoStep/factor';
import { sendTwoStepChanged } from '../services/twoStep/notify';

/**
 * The admin console's account side (/api/admin/users, staff only, routes/adminRoutes.ts):
 * find a person, open their account, and act on it. Every request writes a
 * staff audit line before it answers or acts (lookups included), and an
 * action whose line cannot be written does not happen. Bodies are read field
 * by field; nothing is spread into a database write.
 */

const HEX = /^[a-f0-9]{24}$/i;
const staffOf = (req: Request): string => req.user!.userId;
const noteOf = (body: unknown): string => {
  const n = (body && typeof body === 'object' ? (body as { note?: unknown }).note : undefined);
  return typeof n === 'string' ? n.trim().slice(0, 500) : '';
};

function fail(res: Response, what: string, error: unknown): void {
  if (error instanceof AdminRefusal) { res.status(error.status).json({ success: false, message: error.message }); return; }
  if (isStripeError(error)) { res.status(502).json({ success: false, message: `Stripe said: ${error.message}` }); return; }
  logger.error(what, error as Error);
  res.status(500).json({ success: false, message: 'Something went wrong. Nothing was changed.' });
}

/** The account the route names, or a 404 (and staff cannot act on staff, or on themselves). */
async function target(req: Request, res: Response, opts: { allowStaff?: boolean } = {}): Promise<string | null> {
  const id = String(req.params.id);
  if (!HEX.test(id) || !(await User.exists({ _id: id }))) { res.status(404).json({ success: false, message: 'Account not found' }); return null; }
  if (!opts.allowStaff && (id === staffOf(req) || isStaff(id))) { res.status(403).json({ success: false, message: 'Staff accounts cannot be changed from the console.' }); return null; }
  return id;
}

/** GET /api/admin/me */
export const getMe = (req: Request, res: Response): void => { res.json({ success: true, staff: true, id: staffOf(req) }); };

/** GET /api/admin/users?q= */
export const getSearch = async (req: Request, res: Response): Promise<void> => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.slice(0, 120) : '';
    await staffAudit({ actorId: staffOf(req), action: 'user.search', detail: q });
    res.json({ success: true, users: await searchUsers(q) });
  } catch (e) { fail(res, 'Admin search failed', e); }
};

/** GET /api/admin/users/:id */
export const getUser = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = await target(req, res, { allowStaff: true });
    if (!id) return;
    await staffAudit({ actorId: staffOf(req), action: 'user.open', userId: id });
    const detail = await userDetail(id);
    res.json({ success: true, user: detail, audit: await auditLog({ userId: id, limit: 50 }), isStaff: isStaff(id) });
  } catch (e) { fail(res, 'Admin account read failed', e); }
};

/** POST /api/admin/users/:id/suspend {reason, note} */
export const postSuspend = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = await target(req, res);
    if (!id) return;
    const reason = (req.body as { reason?: unknown })?.reason ?? 'other';
    if (!isSuspendReason(reason)) { res.status(400).json({ success: false, message: 'Pick a reason.' }); return; }
    const note = noteOf(req.body);
    if (note.length < 3) { res.status(400).json({ success: false, message: 'Add a short note on why.' }); return; }
    await staffAudit({ actorId: staffOf(req), action: 'account.suspend', userId: id, detail: `${reason}: ${note}` });
    res.json({ success: true, ...(await suspendAccount(id, reason, staffOf(req))) });
  } catch (e) { fail(res, 'Suspend failed', e); }
};

/** POST /api/admin/users/:id/unsuspend {note} */
export const postUnsuspend = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = await target(req, res);
    if (!id) return;
    await staffAudit({ actorId: staffOf(req), action: 'account.unsuspend', userId: id, detail: noteOf(req.body) });
    res.json({ success: true, ...(await unsuspendAccount(id)) });
  } catch (e) { fail(res, 'Unsuspend failed', e); }
};

/** POST /api/admin/users/:id/resend-verification */
export const postResendVerification = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = await target(req, res);
    if (!id) return;
    const user = await User.findById(id).select('+emailVerificationToken +emailVerificationExpires +emailVerificationRedirect');
    if (!user || user.emailVerified || user.provider === 'guest') { res.status(409).json({ success: false, message: 'This account does not need a verification email.' }); return; }
    await staffAudit({ actorId: staffOf(req), action: 'account.resend-verification', userId: id });
    await sendFreshVerification(user);
    res.json({ success: true });
  } catch (e) { fail(res, 'Resend verification failed', e); }
};

/** POST /api/admin/users/:id/sign-out-everywhere */
export const postSignOutEverywhere = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = await target(req, res);
    if (!id) return;
    await staffAudit({ actorId: staffOf(req), action: 'account.sign-out-everywhere', userId: id, detail: noteOf(req.body) });
    await bumpTokenVersion(id);
    await endAllSignIns(id);
    res.json({ success: true });
  } catch (e) { fail(res, 'Sign out everywhere failed', e); }
};

/**
 * POST /api/admin/users/:id/reset-two-step {note}: a person locked out of
 * two-step (lost phone and recovery codes) after support checked who they
 * are. The factor, remembered devices and waiting sign-ins go, every device
 * is signed out, the person is emailed. Audited first, note required.
 */
export const postResetTwoStep = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = await target(req, res);
    if (!id) return;
    const note = noteOf(req.body);
    if (!note) { res.status(400).json({ success: false, message: 'Say how the person was verified (a note is required).' }); return; }
    await staffAudit({ actorId: staffOf(req), action: 'account.reset-two-step', userId: id, detail: note });
    const had = await removeFactor(id);
    await bumpTokenVersion(id);
    await endAllSignIns(id);
    if (had) void sendTwoStepChanged(id, 'reset-by-staff');
    res.json({ success: true, hadTwoStep: had });
  } catch (e) { fail(res, 'Two-step reset failed', e); }
};

/** POST /api/admin/users/:id/plan {mode: 'comp'|'end-comp'|'subscription', plan, interval, days, note} */
export const postPlan = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = await target(req, res);
    if (!id) return;
    const b = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const mode = b.mode;
    if (mode !== 'comp' && mode !== 'end-comp' && mode !== 'subscription') { res.status(400).json({ success: false, message: 'Pick comp or subscription.' }); return; }
    await staffAudit({ actorId: staffOf(req), action: `plan.${mode}`, userId: id, detail: `${String(b.plan ?? '')} ${String(b.interval ?? b.days ?? '')} ${noteOf(b)}`.trim() });
    if (mode === 'subscription') await changeSubscription(id, { plan: b.plan, interval: b.interval });
    else await setComp(id, mode === 'end-comp' ? { plan: null } : { plan: b.plan, days: b.days, note: b.note }, staffOf(req));
    res.json({ success: true, user: await userDetail(id) });
  } catch (e) { fail(res, 'Plan change failed', e); }
};

/** POST /api/admin/users/:id/refund {amount?, note} */
export const postRefund = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = await target(req, res);
    if (!id) return;
    const amount = (req.body as { amount?: unknown })?.amount;
    await staffAudit({ actorId: staffOf(req), action: 'billing.refund', userId: id, detail: `${amount === undefined ? 'full' : String(amount)} ${noteOf(req.body)}`.trim() });
    res.json({ success: true, refund: await refundLatest(id, { amount }) });
  } catch (e) { fail(res, 'Refund failed', e); }
};

/** POST /api/admin/users/:id/view-as {note}: this browser views as the person, read only, for a few minutes. */
export const postViewAs = async (req: Request, res: Response): Promise<void> => {
  try {
    const id = await target(req, res);
    if (!id) return;
    const started = await startViewAs(res, staffOf(req), id, noteOf(req.body));
    if (!started) { res.status(404).json({ success: false, message: 'Account not found' }); return; }
    res.json({ success: true, viewAs: started });
  } catch (e) { fail(res, 'View as failed', e); }
};

/** GET /api/admin/audit?userId=&actorId=&before= */
export const getAudit = async (req: Request, res: Response): Promise<void> => {
  try {
    const q = (k: string) => (typeof req.query[k] === 'string' ? String(req.query[k]) : undefined);
    const rows = await auditLog({ userId: q('userId'), actorId: q('actorId'), before: q('before') });
    const ids = [...new Set(rows.flatMap((r) => [r.actorId, r.userId]).filter((v): v is string => Boolean(v)))];
    const people = await User.find({ _id: { $in: ids.map((v) => new mongoose.Types.ObjectId(v)) } }).select('name email').lean<Array<{ _id: unknown; name?: string; email?: string }>>();
    res.json({ success: true, rows, people: Object.fromEntries(people.map((p) => [String(p._id), { name: p.name ?? '', email: p.email ?? '' }])) });
  } catch (e) { fail(res, 'Audit log read failed', e); }
};
