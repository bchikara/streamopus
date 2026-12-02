import mongoose from 'mongoose';
import { paymentsConfig } from '../../config/payments';
import Session, { type ISession } from '../../models/Session';
import Webinar, { type IWebinar } from '../../models/Webinar';
import Registrant, { type IRegistrant } from '../../models/Registrant';
import { env } from '../../config/env';
import { watchSecret } from '../../config/secrets';
import { hashWatchToken, newNonce, watchToken } from '../../utils/watchToken';
import type { FieldAnswer } from '../../utils/webinarRules';
import { replayAccess } from '../../utils/webinarRules';
import {
  applicationFee, CHECKOUT_MINUTES, hasAccess, priceText, REFUND_LINE, saleMode, stepTicket,
  type PaymentStatus, type SaleMode, type TicketSignal,
} from '../../utils/payments/ticketRules';
import { logger } from '../../utils/logger';
import { CONSENT_TEXT, sendToRegistrant, watchLinkOf, type RegisterResult } from '../webinarService';
import { endedAtOf, replayFile } from '../webinarWatch';
import { connectClient, sellingAccount } from './payoutAccounts';
import { createTicketCheckout, refundTicket, retrieveCheckout } from './stripeConnect';

/**
 * Selling a webinar seat or its replay: the buyer fills the registration form,
 * Cue holds a seat and sends them to Stripe Checkout on the host's own
 * account; the watch link is issued (emailed, and shown on the page they come
 * back to) only once Stripe says the money arrived. Refunds and chargebacks
 * end access. Every change goes through `stepTicket` and is written only if
 * the row is still in the state it was read in, so the webhook and the
 * landing page can both fulfil the same payment and only one of them wins.
 */

const MIN = 60_000;
const frontend = (): string => env.FRONTEND_URL.split(',')[0].trim().replace(/\/$/, '');

export interface TicketOffer {
  price: number; currency: string; priceText: string; refundLine: string;
  /** Tickets can be bought right now (selling set up, host's account ready, page open). */
  onSale: boolean;
  mode: SaleMode;
}

/** Whether the page sells the live seat, the replay, or nothing right now. */
export async function saleModeOf(w: IWebinar, session: ISession, baseState: string, now = Date.now()): Promise<SaleMode | null> {
  if (baseState === 'open') return 'live';
  if (baseState !== 'ended' || !w.tickets?.replaySales || !w.replay.enabled) return null;
  const open = replayAccess({ endedAt: endedAtOf(session), expiresDays: w.replay.expiresDays, now }).open;
  const ready = open ? Boolean(await replayFile(w, session)) : false;
  return saleMode({ baseState, replaySales: true, replayEnabled: true, replayOpen: open, replayReady: ready });
}

/** The ticket box on the public page, or null for a free event. */
export async function ticketOffer(w: IWebinar, session: ISession, baseState: string): Promise<TicketOffer | null> {
  if (!w.tickets?.enabled) return null;
  const mode = await saleModeOf(w, session, baseState);
  const account = mode ? await sellingAccount(w.userId).catch((e: Error) => { logger.warn('Payout account check failed', { error: e.message }); return null; }) : null;
  const t = w.tickets;
  return { price: t.price, currency: t.currency, priceText: priceText(t.price, t.currency), refundLine: REFUND_LINE[t.refundPolicy], onSale: Boolean(mode && account), mode: mode ?? 'live' };
}

export interface Buyer { email: string; name: string; answers: FieldAnswer[]; timezone?: string }

/** Takes a live seat atomically against capacity (replays have no capacity). */
async function takeSeat(w: IWebinar): Promise<boolean> {
  const capOk = { $or: [{ capacity: null }, { capacity: { $lte: 0 } }, { $expr: { $lt: ['$registered', '$capacity'] } }] };
  return (await Webinar.updateOne({ _id: w._id, open: true, ...capOk }, { $inc: { registered: 1 } })).modifiedCount === 1;
}
const releaseSeat = (webinarId: unknown) => Webinar.updateOne({ _id: webinarId }, { $inc: { registered: -1 } });

interface CheckoutPlan { registrantId: mongoose.Types.ObjectId; accountId: string; mode: SaleMode; fee: number; expiresAt: number }

async function openCheckout(w: IWebinar, session: ISession, publicId: string, email: string, p: CheckoutPlan, attempt: string) {
  const back = `${frontend()}/register/${publicId}`;
  return createTicketCheckout(await connectClient(), p.accountId, {
    registrantId: String(p.registrantId), webinarId: String(w._id), title: session.name, mode: p.mode, email,
    price: w.tickets.price, currency: w.tickets.currency, fee: p.fee, expiresAt: p.expiresAt,
    successUrl: `${back}?paid={CHECKOUT_SESSION_ID}`, cancelUrl: `${back}?unpaid=1`,
  }, `cue-ticket-${String(p.registrantId)}-${attempt}`);
}

const paymentOf = (w: IWebinar, p: CheckoutPlan, c: { id: string; url: string }) => ({
  status: 'pending' as PaymentStatus, mode: p.mode, accountId: p.accountId, checkoutSessionId: c.id, checkoutUrl: c.url,
  expiresAt: new Date(p.expiresAt), amount: w.tickets.price, currency: w.tickets.currency, fee: p.fee,
});

const notOnSale: RegisterResult = { kind: 'refused', status: 409, message: 'Tickets are not on sale right now.' };

/** Register a buyer: a new paid row, or another try for someone whose earlier checkout ran out or was refunded. */
export async function startPaidRegistration(w: IWebinar, session: ISession, publicId: string, mode: SaleMode, buyer: Buyer): Promise<RegisterResult> {
  const accountId = await sellingAccount(w.userId);
  if (!accountId) return notOnSale;
  const cfg = await paymentsConfig();
  const base = { accountId, mode, fee: applicationFee(w.tickets.price, cfg.feePercent), expiresAt: Date.now() + CHECKOUT_MINUTES * MIN };
  const existing = await Registrant.findOne({ webinarId: w._id, email: buyer.email });
  if (existing) return retryPaid(w, session, publicId, existing, base);
  if (mode === 'live' && !(await takeSeat(w))) return { kind: 'refused', status: 409, message: 'This event is full.' };
  const plan = { ...base, registrantId: new mongoose.Types.ObjectId() };
  try {
    const c = await openCheckout(w, session, publicId, buyer.email, plan, 'first');
    const nonce = newNonce();
    await Registrant.create({
      _id: plan.registrantId, webinarId: w._id, sessionId: session._id, userId: w.userId, email: buyer.email, name: buyer.name, answers: buyer.answers,
      consentAt: new Date(), consentText: CONSENT_TEXT, timezone: buyer.timezone, nonce, tokenHash: hashWatchToken(watchToken(watchSecret(), nonce)),
      payment: paymentOf(w, plan, c),
    });
    return { kind: 'checkout', url: c.url };
  } catch (e) {
    if (mode === 'live') await releaseSeat(w._id);
    if ((e as { code?: number }).code === 11000) return { kind: 'again' };
    throw e;
  }
}

async function retryPaid(w: IWebinar, session: ISession, publicId: string, r: IRegistrant, base: Omit<CheckoutPlan, 'registrantId'>): Promise<RegisterResult> {
  if (hasAccess(r.payment)) {
    await sendToRegistrant(w, session, r, 'confirm').catch(() => undefined);
    return { kind: 'again' };
  }
  const pay = r.payment;
  if (!pay || pay.status === 'disputed') return { kind: 'refused', status: 409, message: 'Contact the host about this registration.' };
  if (pay.status === 'pending' && pay.checkoutUrl && pay.expiresAt.getTime() > Date.now() + 2 * MIN) return { kind: 'checkout', url: pay.checkoutUrl };
  const seatHeld = pay.status === 'pending' && pay.mode === 'live';
  if (base.mode === 'live' && !seatHeld && !(await takeSeat(w))) return { kind: 'refused', status: 409, message: 'This event is full.' };
  const plan = { ...base, registrantId: r._id as mongoose.Types.ObjectId };
  const c = await openCheckout(w, session, publicId, r.email, plan, pay.checkoutSessionId.slice(-16));
  const moved = await Registrant.updateOne({ _id: r._id, 'payment.checkoutSessionId': pay.checkoutSessionId }, { $set: { payment: paymentOf(w, plan, c) } });
  if (moved.modifiedCount !== 1) {
    if (base.mode === 'live' && !seatHeld) await releaseSeat(w._id);
    return { kind: 'refused', status: 409, message: 'Try again in a moment.' };
  }
  if (seatHeld && base.mode !== 'live') await releaseSeat(w._id);
  return { kind: 'checkout', url: c.url };
}

export type ApplyOutcome = 'applied' | 'ignored' | 'wrong-account';

/**
 * One payment signal for one row. `account` is the connected account the
 * event came from: a row sold on another account is never touched (one
 * creator's events cannot open or close another creator's tickets).
 */
export async function applyTicketSignal(r: IRegistrant, signal: TicketSignal, from: { account?: string; paymentIntentId?: string } = {}): Promise<ApplyOutcome> {
  const pay = r.payment;
  if (!pay) return 'ignored';
  if (from.account && from.account !== pay.accountId) return 'wrong-account';
  const step = stepTicket(pay.status, signal);
  if (!step.changed) return 'ignored';
  const now = new Date();
  const set: Record<string, unknown> = { 'payment.status': step.next };
  if (from.paymentIntentId && !pay.paymentIntentId) set['payment.paymentIntentId'] = from.paymentIntentId;
  if (step.next === 'paid') set['payment.paidAt'] = pay.paidAt ?? now;
  if (step.next !== 'paid' && step.next !== 'pending') set['payment.endedAt'] = now;
  const won = await Registrant.updateOne({ _id: r._id, 'payment.status': pay.status, 'payment.checkoutSessionId': pay.checkoutSessionId }, { $set: set });
  if (won.modifiedCount !== 1) return 'ignored';
  if (step.seat !== 0 && pay.mode === 'live') await Webinar.updateOne({ _id: r.webinarId }, { $inc: { registered: step.seat } });
  if (step.confirm) await confirmPaid(r);
  return 'applied';
}

async function confirmPaid(r: IRegistrant): Promise<void> {
  const fresh = await Registrant.findById(r._id);
  const w = await Webinar.findById(r.webinarId);
  const session = w ? await Session.findById(w.sessionId) : null;
  if (!fresh || !w || !session) return;
  await sendToRegistrant(w, session, fresh, 'confirm').catch((e: Error) => logger.warn('Ticket confirmation email failed', { webinarId: String(w._id), error: e.message }));
}

/** Finds the row an event is about: by checkout, then registrant id, then payment intent. */
export async function findTicket(keys: { checkoutSessionId?: string; registrantId?: string; paymentIntentId?: string }): Promise<IRegistrant | null> {
  if (keys.checkoutSessionId) {
    const r = await Registrant.findOne({ 'payment.checkoutSessionId': keys.checkoutSessionId });
    if (r) return r;
  }
  if (keys.registrantId && mongoose.Types.ObjectId.isValid(keys.registrantId)) {
    const r = await Registrant.findOne({ _id: keys.registrantId, payment: { $exists: true } });
    // A registrant id alone must agree with the checkout or payment it came with, when they are known.
    if (r && (!keys.checkoutSessionId || keys.checkoutSessionId === r.payment?.checkoutSessionId)) return r;
  }
  if (keys.paymentIntentId) return Registrant.findOne({ 'payment.paymentIntentId': keys.paymentIntentId });
  return null;
}

export interface CheckoutState { status: PaymentStatus | 'unknown'; watchUrl?: string }

/**
 * The page the buyer comes back to asks here. While the webhook has not
 * arrived it reads the checkout from Stripe and fulfils from that (same rules,
 * same write-once guard), as Stripe advises. The watch link is only returned
 * for a paid row of this page, to the browser that holds the checkout id.
 */
export async function checkoutState(publicId: string, checkoutSessionId: string): Promise<CheckoutState> {
  const w = await Webinar.findOne({ publicId }).select('_id');
  let r = w ? await Registrant.findOne({ webinarId: w._id, 'payment.checkoutSessionId': checkoutSessionId }) : null;
  if (!r?.payment) return { status: 'unknown' };
  if (r.payment.status === 'pending') {
    const snap = await retrieveCheckout(await connectClient(), r.payment.accountId, checkoutSessionId).catch((e: Error) => { logger.warn('Checkout read failed', { error: e.message }); return null; });
    if (snap?.status === 'complete') await applyTicketSignal(r, { kind: 'checkout-completed', paid: snap.paymentStatus === 'paid' || snap.paymentStatus === 'no_payment_required' }, { paymentIntentId: snap.paymentIntentId });
    else if (snap?.status === 'expired') await applyTicketSignal(r, { kind: 'checkout-expired' });
    r = await Registrant.findById(r._id);
  }
  if (!r?.payment) return { status: 'unknown' };
  return r.payment.status === 'paid' ? { status: 'paid', watchUrl: watchLinkOf(r) } : { status: r.payment.status };
}

export type RefundResult = { ok: true; status: string } | { ok: false; status: number; message: string };

/** The host refunds one buyer in full (Cue's fee goes back too); access ends at once. */
export async function refundRegistrant(r: IRegistrant): Promise<RefundResult> {
  const pay = r.payment;
  if (!pay || pay.status !== 'paid') return { ok: false, status: 409, message: 'Only a paid ticket can be refunded.' };
  if (!pay.paymentIntentId) return { ok: false, status: 409, message: 'Stripe has not confirmed this payment yet. Try again in a minute.' };
  const status = await refundTicket(await connectClient(), pay.accountId, pay.paymentIntentId, `cue-refund-${String(r._id)}-${pay.checkoutSessionId.slice(-16)}`);
  if (status === 'failed' || status === 'canceled') return { ok: false, status: 502, message: 'Stripe could not refund this payment. Check your Stripe balance.' };
  await applyTicketSignal(r, { kind: 'refunded', full: true });
  return { ok: true, status };
}

/** Refund every paid ticket of a webinar (the host cancelled). Returns how many went through. */
export async function refundAll(webinarId: mongoose.Types.ObjectId): Promise<{ refunded: number; failed: number }> {
  let refunded = 0;
  let failed = 0;
  for await (const r of Registrant.find({ webinarId, 'payment.status': 'paid' }).limit(2000).cursor()) {
    const res = await refundRegistrant(r).catch((e: Error) => { logger.warn('Refund failed', { error: e.message }); return null; });
    if (res?.ok) refunded++; else failed++;
  }
  return { refunded, failed };
}

/** Fallback for a missed expiry event: pending checkouts an hour past their end are expired (seat released). */
export async function expireStaleCheckouts(now = Date.now()): Promise<number> {
  let n = 0;
  for await (const r of Registrant.find({ 'payment.status': 'pending', 'payment.expiresAt': { $lt: new Date(now - 60 * MIN) } }).limit(500).cursor()) {
    if ((await applyTicketSignal(r, { kind: 'checkout-expired' })) === 'applied') n++;
  }
  return n;
}
