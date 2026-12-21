import mongoose from 'mongoose';
import { env } from '../../config/env';
import { TRIAL, type PlanId } from '../../config/plans';
import { LifecycleSend } from '../../models/LifecycleSend';
import { Project, Recording } from '../../models/Project';
import User from '../../models/User';
import { Workspace } from '../../models/Workspace';
import type { BillingState } from '../../utils/billing/billingRules';
import type { Comp } from '../../utils/billing/comp';
import { accessOf, type Access } from '../../utils/billing/entitlement';
import { cleanupDueNow, trialMailDue, type TrialMailKind } from '../../utils/billing/trialMail';
import { logger } from '../../utils/logger';
import { NOT_TRASHED } from '../../utils/trashRules';
import { sendEmail } from '../emailService';
import { sendOnce, tally, type PassResult } from '../lifecycle/send';
import { trashTake } from '../trash/moves';
import { trialMail } from './trialEmails';
import { track } from '../analytics/track';
import { billingLinks } from './webhookStore';

/**
 * The hourly trial pass (services/lifecycle/tick.ts): each account whose
 * trial is running or ended recently gets the trial email that is due, once
 * (services/lifecycle/send.ts claims it per trial). With READONLY_CLEANUP on,
 * an account read-only for TRIAL.keepDays is warned, and TRIAL.warnDays after
 * the warning its recordings move to the Trash, whose own 30 days apply.
 * Never before a warning went out, never for an account that pays again.
 */

const DAY = 86_400_000;
const BATCH = 1000;
/** Takes moved to the Trash per account per pass; the rest go on the next hour. */
const CLEANUP_TAKES = 200;

interface Row { _id: mongoose.Types.ObjectId; email: string; name?: string; plan?: PlanId; billing?: BillingState; comp?: Comp | null; trialEndsAt?: Date }

async function mail(u: Row, a: Access, kind: TrialMailKind, key: string, moveAt?: Date) {
  return sendOnce(String(u._id), kind, key, () => sendEmail({
    kind, to: u.email, ...trialMail({ kind, trialEndsAt: a.trialEndsAt ?? new Date(), ...(moveAt ? { moveAt } : {}) }, u.name, billingLinks()),
  }));
}

/** Shows this account pays for: its personal shows and every show in a workspace it owns. */
async function paidShows(userId: mongoose.Types.ObjectId): Promise<mongoose.Types.ObjectId[]> {
  const owned = await Workspace.find({ ownerId: userId }).distinct('_id') as mongoose.Types.ObjectId[];
  return await Project.find({ $or: [{ userId, workspaceId: { $exists: false } }, { userId, workspaceId: null }, { workspaceId: { $in: owned } }] }).distinct('_id') as mongoose.Types.ObjectId[];
}

/** Moves the account's recordings to the Trash, once warned at least TRIAL.warnDays ago; warns first when it never was. */
async function cleanup(u: Row, a: Access, now: Date, r: PassResult): Promise<void> {
  const key = (a.keptUntil as Date).toISOString();
  const warned = await LifecycleSend.findOne({ userId: u._id, kind: 'readonly_cleanup_warning', key }).select('sentAt').lean<{ sentAt: Date } | null>();
  if (!warned) { tally(r, await mail(u, a, 'readonly_cleanup_warning', key, new Date(now.getTime() + TRIAL.warnDays * DAY))); return; }
  if (now.getTime() - warned.sentAt.getTime() < TRIAL.warnDays * DAY) return;
  const takes = await Recording.find({ projectId: { $in: await paidShows(u._id) }, ...NOT_TRASHED }).limit(CLEANUP_TAKES).distinct('_id');
  let moved = 0;
  for (const id of takes) if (await trashTake(id, String(u._id), now)) moved++;
  if (moved) logger.info('Read-only account: recordings moved to the Trash', { userId: String(u._id), moved });
}

/** The analytics moment an account turned read-only: sent on the passes within two days of it (the funnel and PostHog keep it once). */
function noteReadOnly(u: Row, a: Access, now: Date): void {
  if (a.state !== 'read-only' || !a.readOnlySince || now.getTime() - a.readOnlySince.getTime() > 2 * DAY) return;
  const reason = a.reason === 'plan-ended' ? 'plan_ended' : 'trial_ended';
  track(u._id, 'went_read_only', { reason }, { dedupeKey: `${String(u._id)}:read-only:${a.readOnlySince.toISOString()}` });
}

export async function trialPass(now = new Date()): Promise<PassResult> {
  const r: PassResult = { sent: 0, failed: 0 };
  const from = new Date(now.getTime() - (TRIAL.keepDays + TRIAL.warnDays + 30) * DAY);
  const to = new Date(now.getTime() + (TRIAL.days + 1) * DAY);
  // Trials running or ended lately, and paid plans that ended lately (read-only too, kept the same 90 days).
  const rows = await User.find({ provider: { $ne: 'guest' }, $or: [
    { trialEndsAt: { $gte: from, $lte: to } },
    { 'billing.status': { $in: ['canceled', 'unpaid', 'incomplete', 'paused'] }, 'billing.currentPeriodEnd': { $gte: from, $lte: now } },
  ] })
    .sort({ trialEndsAt: 1 }).limit(BATCH).select('email name plan billing comp trialEndsAt').lean<Row[]>();
  for (const u of rows) {
    const a = accessOf(u, now, env.BILLING_GRACE_DAYS);
    noteReadOnly(u, a, now);
    try {
      if (cleanupDueNow(a, now, env.READONLY_CLEANUP)) { await cleanup(u, a, now, r); continue; }
      const due = trialMailDue(a, now, env.READONLY_CLEANUP);
      if (due) tally(r, await mail(u, a, due.kind, due.key, due.kind === 'readonly_cleanup_warning' ? a.keptUntil ?? undefined : undefined));
    } catch (e) {
      r.failed++;
      logger.warn('Trial pass: account skipped', { userId: String(u._id), error: (e as Error).message });
    }
  }
  if (r.sent || r.failed) logger.info('Trial emails', { ...r });
  return r;
}
