import mongoose from 'mongoose';
import Tip, { type ITip } from '../../models/Tip';
import { paymentsConfig } from '../../config/payments';
import { cleanLine } from '../streamChat/sanitize';
import { chatWordsOf, maskerFor } from '../streamChat/blockedWords';
import { personalWorkspace } from '../workspaceAccess';
import { connectClient, sellingAccount } from '../payments/payoutAccounts';
import { holdOf } from '../trust/holds';
import { logger } from '../../utils/logger';
import {
  TIP_MESSAGE_MAX, TIP_NAME_MAX, platformFee, readTipAmount, stepTip, tipSettingsOf, tipTotals,
  type TipSignal, type TipStatus, type TipTotals,
} from '../../utils/payments/tipRules';
import { creatorName, creatorPageUrl, findByPublicId } from './creatorMoney';
import { createTipCheckout, refundTip } from './moneyStripe';
import { tipAlert } from './tipAlerts';

/**
 * Tips: the viewer's request is checked here (the creator's tips on, their
 * Stripe account able to take cards, the amount within the limits), the name
 * and message are cleaned and masked with the creator's blocked words
 * (services/streamChat/blockedWords.ts, the same list as stream chat), a row
 * is written first, then a Checkout Session on the creator's account. Only
 * Stripe's events (or a read of the session) make a tip paid; the alert goes
 * out once, when it does.
 */

const CHECKOUT_MS = 30 * 60_000;

export type StartTip = { ok: true; url: string } | { ok: false; status: number; message: string };

/** Which show the tip came from: a watch link of one of this creator's sessions (also the embed's). */
async function sourceOf(creatorId: mongoose.Types.ObjectId, raw: unknown): Promise<ITip['source']> {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const kind = r.kind === 'embed' ? 'embed' : r.watch ? 'watch' : 'page';
  if (typeof r.watch !== 'string') return { kind: 'page', sessionId: null };
  const { openByToken } = await import('../webinarWatch');
  const o = await openByToken(r.watch);
  if (!o || String(o.w.userId) !== String(creatorId)) return { kind: 'page', sessionId: null };
  return { kind, sessionId: o.session._id as mongoose.Types.ObjectId };
}

async function cleanWords(creatorId: mongoose.Types.ObjectId, name: unknown, message: unknown): Promise<{ name: string; message: string }> {
  const ws = await personalWorkspace(String(creatorId));
  const mask = maskerFor(await chatWordsOf(String(ws._id)));
  return { name: mask(cleanLine(name, TIP_NAME_MAX)), message: mask(cleanLine(message, TIP_MESSAGE_MAX)) };
}

/** POST /api/money/public/:publicId/tips {amount, name?, message?, source?} */
export async function startTip(publicId: unknown, body: Record<string, unknown>): Promise<StartTip> {
  const m = await findByPublicId(publicId);
  if (!m || await holdOf({ ownerId: m.userId })) return { ok: false, status: 404, message: 'This page does not exist.' };
  const settings = tipSettingsOf(m.tips);
  const account = settings.enabled ? await sellingAccount(m.userId) : null;
  if (!account) return { ok: false, status: 409, message: 'Tips are not open right now.' };
  const amount = readTipAmount(body.amount);
  if (!amount.ok) return { ok: false, status: 400, message: amount.message };
  const cfg = await paymentsConfig();
  const fee = platformFee(amount.cents, cfg.tipFeePercent ?? 5);
  const words = await cleanWords(m.userId, body.name, body.message);
  const _id = new mongoose.Types.ObjectId();
  const expiresAt = Date.now() + CHECKOUT_MS;
  const page = creatorPageUrl(m.publicId);
  await Tip.create({
    _id, userId: m.userId, accountId: account, checkoutSessionId: `pending:${String(_id)}`, status: 'pending',
    amount: amount.cents, fee, currency: settings.currency, ...words, source: await sourceOf(m.userId, body.source), expiresAt: new Date(expiresAt),
  });
  try {
    const cs = await createTipCheckout(await connectClient(), account, {
      tipId: String(_id), creatorName: await creatorName(m.userId), amount: amount.cents, currency: settings.currency, fee, expiresAt,
      successUrl: `${page}?tip=thanks`, cancelUrl: `${page}?tip=cancelled`,
    });
    await Tip.updateOne({ _id, status: 'pending' }, { $set: { checkoutSessionId: cs.id } });
    return { ok: true, url: cs.url };
  } catch (e) {
    await Tip.updateOne({ _id, status: 'pending' }, { $set: { status: 'failed', endedAt: new Date() } });
    throw e;
  }
}

export type TipOutcome = 'applied' | 'ignored' | 'wrong-account';

/** One signal from Stripe, applied only if the row is still in the state read (the webhook and a retry cannot both win). */
export async function applyTipSignal(t: ITip, signal: TipSignal, from: { account?: string; paymentIntentId?: string }): Promise<TipOutcome> {
  if (from.account !== t.accountId) return 'wrong-account';
  if (from.paymentIntentId && t.paymentIntentId && from.paymentIntentId !== t.paymentIntentId) return 'ignored';
  const step = stepTip(t.status, signal);
  if (!step) return 'ignored';
  const now = new Date();
  const set: Record<string, unknown> = { status: step.next };
  if (step.next === 'paid' && !t.paidAt) set.paidAt = now;
  if (from.paymentIntentId && !t.paymentIntentId) set.paymentIntentId = from.paymentIntentId;
  if (['expired', 'failed', 'refunded'].includes(step.next)) set.endedAt = now;
  const r = await Tip.updateOne({ _id: t._id, status: t.status }, { $set: set });
  if (r.modifiedCount !== 1) return 'ignored';
  if (step.alert) await tipAlert(t._id as mongoose.Types.ObjectId).catch((e: Error) => logger.warn('Tip alert failed', { error: e.message }));
  return 'applied';
}

/** The tip an event is about: by Stripe's checkout id, else by its payment intent, else our metadata on a row still waiting for its checkout id. */
export async function findTip(keys: { checkoutSessionId?: string; tipId?: string; paymentIntentId?: string }): Promise<ITip | null> {
  if (keys.checkoutSessionId) {
    const byCs = await Tip.findOne({ checkoutSessionId: keys.checkoutSessionId });
    if (byCs) return byCs;
  }
  if (keys.paymentIntentId) {
    const byPi = await Tip.findOne({ paymentIntentId: keys.paymentIntentId });
    if (byPi) return byPi;
  }
  if (keys.tipId && mongoose.Types.ObjectId.isValid(keys.tipId)) return Tip.findOne({ _id: keys.tipId, checkoutSessionId: `pending:${keys.tipId}` });
  return null;
}

export interface TipRow { id: string; at: number; name: string; message: string; amount: number; fee: number; currency: string; status: TipStatus; source: string; refundable: boolean }

const rowOf = (t: ITip): TipRow => ({
  id: String(t._id), at: (t.paidAt ?? t.createdAt).getTime(), name: t.name || 'Someone', message: t.message, amount: t.amount, fee: t.fee,
  currency: t.currency, status: t.status, source: t.source?.kind ?? 'page', refundable: t.status === 'paid' && Boolean(t.paymentIntentId),
});

/** The creator's tips (paid, refunded, disputed; newest first) and totals: all time and the last 30 days, per currency. */
export async function tipsOf(userId: string, before?: number): Promise<{ tips: TipRow[]; totals: Record<string, { all: TipTotals; month: TipTotals }> }> {
  const uid = new mongoose.Types.ObjectId(userId);
  const shown: TipStatus[] = ['paid', 'refunded', 'disputed'];
  const rows = await Tip.find({ userId: uid, status: { $in: shown }, ...(before ? { createdAt: { $lt: new Date(before) } } : {}) }).sort({ createdAt: -1 }).limit(50);
  const all = await Tip.find({ userId: uid, status: 'paid' }).select('status amount fee currency paidAt').lean<Array<{ status: TipStatus; amount: number; fee: number; currency: string; paidAt?: Date }>>();
  const monthAgo = Date.now() - 30 * 86_400_000;
  const totals: Record<string, { all: TipTotals; month: TipTotals }> = {};
  for (const cur of [...new Set(all.map((r) => r.currency))]) {
    const mine = all.filter((r) => r.currency === cur);
    totals[cur] = { all: tipTotals(mine), month: tipTotals(mine.filter((r) => (r.paidAt?.getTime() ?? 0) >= monthAgo)) };
  }
  return { tips: rows.map(rowOf), totals };
}

export type TipRefund = { ok: true; status: string } | { ok: false; status: number; message: string };

/** The creator refunds a tip in full (Cue's fee goes back too); the webhook confirms it, the row changes at once. */
export async function refundTipOf(userId: string, tipId: string): Promise<TipRefund> {
  if (!mongoose.Types.ObjectId.isValid(tipId)) return { ok: false, status: 404, message: 'Tip not found.' };
  const t = await Tip.findOne({ _id: tipId, userId: new mongoose.Types.ObjectId(userId) });
  if (!t) return { ok: false, status: 404, message: 'Tip not found.' };
  if (t.status !== 'paid' || !t.paymentIntentId) return { ok: false, status: 409, message: 'Only a paid tip can be refunded.' };
  const status = await refundTip(await connectClient(), t.accountId, t.paymentIntentId, String(t._id));
  await applyTipSignal(t, { kind: 'refunded', full: true }, { account: t.accountId, paymentIntentId: t.paymentIntentId });
  return { ok: true, status };
}

/** Checkouts nobody finished: expired after their time (the retention sweep, in case Stripe's event was missed). */
export async function expireStaleTips(now = Date.now()): Promise<number> {
  const r = await Tip.updateMany({ status: 'pending', expiresAt: { $lt: new Date(now - 60 * 60_000) } }, { $set: { status: 'expired', endedAt: new Date(now) } });
  return r.modifiedCount;
}
