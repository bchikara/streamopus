import mongoose from 'mongoose';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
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
import { CONSENT_TEXT, sendToRegistrant, watchLinkOf, whenText, type RegisterResult } from '../webinarService';
import { endedAtOf, replayFile } from '../webinarWatch';
import { connectClient, sellingAccount } from './payoutAccounts';
import { createTicketCheckout, expireCheckout, refundTicket, retrieveCheckout } from './stripeConnect';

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

/** `checkoutKey`: the key a tab got with its checkout (sessionStorage), sent back when that tab registers again. */
export interface Buyer { email: string; name: string; answers: FieldAnswer[]; timezone?: string; checkoutKey?: string }

/** Takes a live seat atomically against capacity (replays have no capacity). */
async function takeSeat(w: IWebinar): Promise<boolean> {
  const capOk = { $or: [{ capacity: null }, { capacity: { $lte: 0 } }, { $expr: { $lt: ['$registered', '$capacity'] } }] };
  return (await Webinar.updateOne({ _id: w._id, open: true, ...capOk }, { $inc: { registered: 1 } })).modifiedCount === 1;
}
const releaseSeat = (webinarId: unknown) => Webinar.updateOne({ _id: webinarId }, { $inc: { registered: -1 } });

interface CheckoutPlan { registrantId: mongoose.Types.ObjectId; accountId: string; mode: SaleMode; fee: number; expiresAt: number }

/** A random key the buying browser keeps (sessionStorage) and shows on its way back; only its hash is stored. */
const newBrowserKey = (): string => randomBytes(24).toString('base64url');
const keyHash = (key: string): string => createHash('sha256').update(key, 'utf8').digest('hex');
function sameKey(key: unknown, hash: string | undefined): boolean {
  if (typeof key !== 'string' || key.length < 16 || key.length > 128 || !hash) return false;
  const a = Buffer.from(keyHash(key), 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

async function openCheckout(w: IWebinar, session: ISession, publicId: string, email: string, p: CheckoutPlan, attempt: string) {
  const back = `${frontend()}/register/${publicId}`;
  return createTicketCheckout(await connectClient(), p.accountId, {
    registrantId: String(p.registrantId), webinarId: String(w._id), title: session.name, mode: p.mode, email,
    price: w.tickets.price, currency: w.tickets.currency, fee: p.fee, expiresAt: p.expiresAt,
    successUrl: `${back}?paid={CHECKOUT_SESSION_ID}`, cancelUrl: `${back}?unpaid=1`,
  }, `cue-ticket-${String(p.registrantId)}-${attempt}`);
}

/** Best effort: a checkout we will not use must not stay payable. */
async function closeQuietly(accountId: string, sessionId: string): Promise<void> {
  await expireCheckout(await connectClient(), accountId, sessionId).catch((e: Error) => logger.warn('Could not expire an unused checkout', { error: e.message }));
}

const paymentOf = (w: IWebinar, p: CheckoutPlan, c: { id: string; url: string }, browserKey: string, prior: string[] = []) => ({
  status: 'pending' as PaymentStatus, mode: p.mode, accountId: p.accountId, checkoutSessionId: c.id, checkoutUrl: c.url,
  ...(prior.length ? { priorCheckoutIds: prior.slice(-10) } : {}), browserKeyHash: keyHash(browserKey),
  expiresAt: new Date(p.expiresAt), amount: w.tickets.price, currency: w.tickets.currency, fee: p.fee,
});

const notOnSale: RegisterResult = { kind: 'refused', status: 409, message: 'Tickets are not on sale right now.' };

/**
 * Register a buyer: a new paid row, or another try on an existing unpaid row.
 * The checkout address goes only to the browser that asked for it (with a
 * fresh key); an existing row's earlier checkout is never handed out.
 */
export async function startPaidRegistration(w: IWebinar, session: ISession, publicId: string, mode: SaleMode, buyer: Buyer): Promise<RegisterResult> {
  const accountId = await sellingAccount(w.userId);
  if (!accountId) return notOnSale;
  const cfg = await paymentsConfig();
  const base = { accountId, mode, fee: applicationFee(w.tickets.price, cfg.feePercent), expiresAt: Date.now() + CHECKOUT_MINUTES * MIN };
  const existing = await Registrant.findOne({ webinarId: w._id, email: buyer.email });
  if (existing) return retryPaid(w, session, publicId, existing, base, buyer.checkoutKey);
  if (mode === 'live' && !(await takeSeat(w))) return { kind: 'refused', status: 409, message: 'This event is full.' };
  const plan = { ...base, registrantId: new mongoose.Types.ObjectId() };
  let opened: { id: string; url: string } | null = null;
  try {
    const c = await openCheckout(w, session, publicId, buyer.email, plan, 'first');
    opened = c;
    const key = newBrowserKey();
    const nonce = newNonce();
    await Registrant.create({
      _id: plan.registrantId, webinarId: w._id, sessionId: session._id, userId: w.userId, email: buyer.email, name: buyer.name, answers: buyer.answers,
      consentAt: new Date(), consentText: CONSENT_TEXT, timezone: buyer.timezone, nonce, tokenHash: hashWatchToken(watchToken(watchSecret(), nonce)),
      payment: paymentOf(w, plan, c, key),
    });
    return { kind: 'checkout', url: c.url, key };
  } catch (e) {
    if (mode === 'live') await releaseSeat(w._id);
    // Someone registered the same address at the same moment: this checkout belongs to no row, so close it.
    if (opened) await closeQuietly(accountId, opened.id);
    if ((e as { code?: number }).code === 11000) return { kind: 'again' };
    throw e;
  }
}

type Settled = 'closed' | 'paid' | 'open';

/**
 * Before a pending row gets a new checkout, its current one is expired at
 * Stripe so it can never be paid without a ticket. If Stripe says it already
 * completed, that payment is applied to the row instead.
 */
async function settleOpenCheckout(r: IRegistrant): Promise<Settled> {
  const pay = r.payment;
  if (!pay) return 'open';
  const client = await connectClient();
  try {
    await expireCheckout(client, pay.accountId, pay.checkoutSessionId);
    return 'closed';
  } catch {
    const snap = await retrieveCheckout(client, pay.accountId, pay.checkoutSessionId).catch(() => null);
    if (snap?.status === 'expired') return 'closed';
    if (snap?.status === 'complete' && (snap.paymentStatus === 'paid' || snap.paymentStatus === 'no_payment_required')) {
      await applyTicketSignal(r, { kind: 'checkout-completed', paid: true }, { paymentIntentId: snap.paymentIntentId });
      return 'paid';
    }
    return 'open';
  }
}

/** A pending checkout this close to its end may be replaced by anyone; before that only the paying tab can. */
const REPLACE_WITHIN_MS = 5 * MIN;
/** At most one "finish paying" email per registration this often. */
const RESUME_EVERY_MS = 10 * MIN;

/**
 * Someone typed an address whose payment is still open, without the paying
 * tab's key. Nothing about the checkout changes (an email alone must not be
 * able to cancel someone's payment): the address gets the checkout link by
 * email, at most once per 10 minutes, and the screen says "check your email".
 */
async function sendResume(w: IWebinar, session: ISession, r: IRegistrant): Promise<RegisterResult> {
  const pay = r.payment;
  if (!pay?.checkoutUrl) return { kind: 'again' };
  const now = new Date();
  const claimed = await Registrant.updateOne(
    { _id: r._id, 'payment.checkoutSessionId': pay.checkoutSessionId, $or: [{ 'payment.resumeSentAt': { $exists: false } }, { 'payment.resumeSentAt': { $lt: new Date(now.getTime() - RESUME_EVERY_MS) } }] },
    { $set: { 'payment.resumeSentAt': now } },
  );
  if (claimed.modifiedCount === 1) {
    const expires = whenText(pay.expiresAt.getTime(), r.timezone || session.timezone);
    await sendToRegistrant(w, session, r, 'resume', { link: pay.checkoutUrl, expires }).catch((e: Error) => logger.warn('Finish-paying email failed', { error: e.message }));
  }
  return { kind: 'again' };
}

async function retryPaid(w: IWebinar, session: ISession, publicId: string, r: IRegistrant, base: Omit<CheckoutPlan, 'registrantId'>, tabKey?: string): Promise<RegisterResult> {
  if (hasAccess(r.payment)) {
    // Never shows anything on screen for an address someone typed: the link goes to that mailbox.
    await sendToRegistrant(w, session, r, 'confirm').catch(() => undefined);
    return { kind: 'again' };
  }
  const pay = r.payment;
  if (!pay || pay.status === 'disputed') return { kind: 'refused', status: 409, message: 'Contact the host about this registration.' };
  if (pay.status === 'pending') {
    const sameTab = sameKey(tabKey, pay.browserKeyHash);
    const lasting = pay.expiresAt.getTime() > Date.now() + REPLACE_WITHIN_MS;
    if (lasting && sameTab && pay.checkoutUrl && tabKey) return { kind: 'checkout', url: pay.checkoutUrl, key: tabKey };
    if (lasting && !sameTab) return sendResume(w, session, r);
    const settled = await settleOpenCheckout(r);
    if (settled === 'paid') return { kind: 'again' };
    if (settled === 'open') return { kind: 'refused', status: 409, message: 'A payment for this address is still being processed. Check your email, or try again in a few minutes.' };
  }
  return replaceCheckout(w, session, publicId, r, base);
}

/** A new checkout for an unpaid row, for the browser that asked; the old one is already closed at Stripe. */
async function replaceCheckout(w: IWebinar, session: ISession, publicId: string, r: IRegistrant, base: Omit<CheckoutPlan, 'registrantId'>): Promise<RegisterResult> {
  const pay = r.payment;
  if (!pay) return { kind: 'refused', status: 409, message: 'Try again in a moment.' };
  const seatHeld = pay.status === 'pending' && pay.mode === 'live';
  if (base.mode === 'live' && !seatHeld && !(await takeSeat(w))) return { kind: 'refused', status: 409, message: 'This event is full.' };
  const plan = { ...base, registrantId: r._id as mongoose.Types.ObjectId };
  // One Stripe session per attempt: concurrent retries must never share (and then close) the same checkout.
  const key = newBrowserKey();
  const c = await openCheckout(w, session, publicId, r.email, plan, keyHash(key).slice(0, 24));
  const prior = [...(pay.priorCheckoutIds ?? []), pay.checkoutSessionId];
  const moved = await Registrant.updateOne(
    { _id: r._id, 'payment.checkoutSessionId': pay.checkoutSessionId, 'payment.status': pay.status },
    { $set: { payment: paymentOf(w, plan, c, key, prior) } },
  );
  if (moved.modifiedCount !== 1) {
    if (base.mode === 'live' && !seatHeld) await releaseSeat(w._id);
    const now = await Registrant.findById(r._id).select('payment.checkoutSessionId').lean<{ payment?: { checkoutSessionId?: string } }>();
    if (now?.payment?.checkoutSessionId !== c.id) await closeQuietly(plan.accountId, c.id);
    return { kind: 'refused', status: 409, message: 'Try again in a moment.' };
  }
  if (seatHeld && base.mode !== 'live') await releaseSeat(w._id);
  return { kind: 'checkout', url: c.url, key };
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
  // A paid registrant reaches the host's CRM once paid, never while pending.
  await (await import('../crm/sync')).queueContact(fresh._id, 'registered');
}

export interface TicketMatch {
  r: IRegistrant;
  /** The event is about an earlier, replaced checkout of this row (not the current one). */
  stray: boolean;
}

/**
 * Finds the row an event is about. Checkout events by their session id
 * (current or replaced); charge, refund and dispute events by payment intent
 * first, then the registrant id from the charge's metadata. When the event and
 * the row both name a payment intent they must be the same one.
 */
export async function findTicket(keys: { checkoutSessionId?: string; registrantId?: string; paymentIntentId?: string }): Promise<TicketMatch | null> {
  let r: IRegistrant | null = null;
  if (keys.checkoutSessionId) {
    r = await Registrant.findOne({ 'payment.checkoutSessionId': keys.checkoutSessionId })
      ?? await Registrant.findOne({ 'payment.priorCheckoutIds': keys.checkoutSessionId });
  } else {
    if (keys.paymentIntentId) r = await Registrant.findOne({ 'payment.paymentIntentId': keys.paymentIntentId });
    if (!r && keys.registrantId && mongoose.Types.ObjectId.isValid(keys.registrantId)) r = await Registrant.findOne({ _id: keys.registrantId, payment: { $exists: true } });
  }
  if (!r?.payment) return null;
  const rowPi = r.payment.paymentIntentId;
  if (keys.paymentIntentId && rowPi && keys.paymentIntentId !== rowPi) return null;
  return { r, stray: Boolean(keys.checkoutSessionId && keys.checkoutSessionId !== r.payment.checkoutSessionId) };
}

/** Money that arrived on a replaced checkout belongs to no ticket: it goes straight back to the buyer. */
export async function refundStray(accountId: string, checkoutSessionId: string, paymentIntentId: string | undefined): Promise<boolean> {
  if (!paymentIntentId) return false;
  await refundTicket(await connectClient(), accountId, paymentIntentId, `cue-stray-${checkoutSessionId}`);
  logger.warn('Refunded a payment on a replaced checkout', { checkoutSessionId });
  return true;
}

export interface CheckoutState { status: PaymentStatus | 'unknown'; watchUrl?: string }

/**
 * The page the buyer comes back to asks here, with the key its browser kept
 * from the register answer. Without that key it learns nothing (the checkout
 * id alone sits in browser history). While the webhook has not arrived it
 * reads the checkout from Stripe and fulfils from that (same rules, same
 * write-once guard), as Stripe advises.
 */
export async function checkoutState(publicId: string, checkoutSessionId: string, browserKey: unknown): Promise<CheckoutState> {
  const w = await Webinar.findOne({ publicId }).select('_id');
  let r = w ? await Registrant.findOne({ webinarId: w._id, 'payment.checkoutSessionId': checkoutSessionId }) : null;
  if (!r?.payment || !sameKey(browserKey, r.payment.browserKeyHash)) return { status: 'unknown' };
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
