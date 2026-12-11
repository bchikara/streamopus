import mongoose from 'mongoose';
import Membership, { type IMembership } from '../../models/Membership';
import MemberTier from '../../models/MemberTier';
import Webinar, { type IWebinar } from '../../models/Webinar';
import Session from '../../models/Session';
import Registrant, { type IRegistrant } from '../../models/Registrant';
import CreatorMoney from '../../models/CreatorMoney';
import { memberHasAccess, tierOpens } from '../../utils/payments/memberRules';
import { priceText } from '../../utils/payments/ticketRules';
import { hashWatchToken, newNonce, watchToken } from '../../utils/watchToken';
import { watchSecret } from '../../config/secrets';
import { connectClient } from '../payments/payoutAccounts';
import { holdOf } from '../trust/holds';
import { CONSENT_TEXT, findWebinarByPublicId, slotOf, watchLinkOf } from '../webinarService';
import { creatorName, creatorPageUrl, findByPublicId } from './creatorMoney';
import { membersOnlyOf } from './memberAccess';
import { applySub, sendMemberMail } from './memberState';
import { membershipByKey, memberPageUrl } from './memberships';
import { createMemberPortal, createPortalConfig, setMemberCancel } from './moneyStripe';

/**
 * The member page (/members/<key>), Patreon's "Manage membership" with the
 * trap taken out: the tier, the price, when it renews or ends, the
 * members-only shows, and Cancel in one click (cancel at the period end, so
 * the month they paid for stays theirs; Keep undoes it). Card and receipts
 * live in Stripe's customer portal on the creator's account. Everything is
 * reached only by the member's own key.
 */

export interface MemberShow { publicId: string; title: string; start: number; replay: boolean }

export interface MemberView {
  creator: string; creatorPage: string; tier: string; price: string; status: IMembership['status'];
  access: boolean; renews: number | null; ending: boolean; canCancel: boolean; canPortal: boolean;
  shows: MemberShow[];
}

async function showsFor(m: IMembership): Promise<MemberShow[]> {
  const ws = await Webinar.find({ userId: m.userId, 'members.only': true }).select('publicId sessionId members replay takedown').limit(50);
  const out: MemberShow[] = [];
  for (const w of ws) {
    if (!tierOpens(membersOnlyOf(w), String(m.tierId)) || w.takedown?.at) continue;
    const s = await Session.findById(w.sessionId).select('name date startTime endTime timezone status');
    if (!s || s.status === 'cancelled') continue;
    out.push({ publicId: w.publicId, title: s.name, start: slotOf(s).start, replay: Boolean(w.replay?.enabled) });
  }
  return out.sort((a, b) => b.start - a.start).slice(0, 20);
}

export async function memberView(key: unknown): Promise<MemberView | null> {
  const m = await membershipByKey(key);
  // A join whose checkout never opened is nobody's page; a pending one is "confirming your payment" (back from Stripe before the webhook).
  if (!m || m.checkoutSessionId.startsWith('pending:') || await holdOf({ ownerId: m.userId })) return null;
  const tier = await MemberTier.findById(m.tierId).select('name').lean<{ name: string }>();
  const money = await CreatorMoney.findOne({ userId: m.userId }).select('publicId').lean<{ publicId: string }>();
  const access = memberHasAccess(m, new Date());
  const live = m.status === 'active' || m.status === 'past_due';
  return {
    creator: await creatorName(m.userId), creatorPage: money ? creatorPageUrl(money.publicId) : '', tier: tier?.name ?? 'Member',
    price: `${priceText(m.amount, m.currency)} a month`, status: m.status, access,
    renews: m.currentPeriodEnd?.getTime() ?? null, ending: m.cancelAtPeriodEnd,
    canCancel: live && Boolean(m.subscriptionId), canPortal: Boolean(m.customerId), shows: access ? await showsFor(m) : [],
  };
}

export type PortalResult<T> = { ok: true; value: T } | { ok: false; status: number; message: string };

/** One click: cancel at the period end (true) or keep it (false). Stripe's answer is applied at once; the webhook later changes nothing. */
export async function setCancel(key: unknown, cancel: boolean): Promise<PortalResult<MemberView>> {
  const m = await membershipByKey(key);
  if (!m) return { ok: false, status: 404, message: 'This member link does not work.' };
  if (!m.subscriptionId || (m.status !== 'active' && m.status !== 'past_due')) return { ok: false, status: 409, message: 'This membership is not running.' };
  if (m.cancelAtPeriodEnd !== cancel) {
    const snap = await setMemberCancel(await connectClient(), m.accountId, m.subscriptionId, cancel, `cue-member-${cancel ? 'cancel' : 'keep'}-${String(m._id)}-${m.currentPeriodEnd?.getTime() ?? 0}`);
    if (snap) await applySub(m, snap);
  }
  const view = await memberView(key);
  return view ? { ok: true, value: view } : { ok: false, status: 404, message: 'This member link does not work.' };
}

/** Stripe's customer portal on the creator's account (card, receipts, cancel at the period end). */
export async function portalLink(key: unknown): Promise<PortalResult<string>> {
  const m = await membershipByKey(key);
  if (!m?.customerId || typeof key !== 'string') return { ok: false, status: 404, message: 'This member link does not work.' };
  const client = await connectClient();
  const money = await CreatorMoney.findOne({ userId: m.userId });
  if (!money) return { ok: false, status: 404, message: 'This member link does not work.' };
  let config = money.portalConfigAccount === m.accountId ? money.portalConfigId : undefined;
  if (!config) {
    config = await createPortalConfig(client, m.accountId, await creatorName(m.userId));
    await CreatorMoney.updateOne({ _id: money._id }, { $set: { portalConfigId: config, portalConfigAccount: m.accountId } });
  }
  return { ok: true, value: await createMemberPortal(client, m.accountId, m.customerId, config, memberPageUrl(key)) };
}

/** A member opens a members-only show: their own registration (made once), and its watch link. */
export async function memberWatch(key: unknown, publicId: unknown): Promise<PortalResult<string>> {
  const m = await membershipByKey(key);
  if (!m || !memberHasAccess(m, new Date())) return { ok: false, status: 403, message: 'Your membership does not open this show now.' };
  const w = typeof publicId === 'string' ? await findWebinarByPublicId(publicId.slice(0, 64)) : null;
  if (!w || String(w.userId) !== String(m.userId) || !membersOnlyOf(w).only || !tierOpens(membersOnlyOf(w), String(m.tierId))) return { ok: false, status: 404, message: 'This show is not open to your tier.' };
  if (await holdOf({ ownerId: w.userId, takedown: w.takedown })) return { ok: false, status: 410, message: 'This show is no longer available.' };
  // Security review 2026-12-11: a member's registration is found by its membership, never by email (an email
  // proves nothing: anyone can join with anyone's address), and no other registrant is ever changed or handed out.
  const mine = await Registrant.findOne({ webinarId: w._id, memberId: m._id });
  if (mine) return { ok: true, value: watchLinkOf(mine) };
  const made = await createMemberRegistrant(w, m, m.email) ?? await createMemberRegistrant(w, m, placeholderOf(m));
  if (made) return { ok: true, value: watchLinkOf(made) };
  const raced = await Registrant.findOne({ webinarId: w._id, memberId: m._id });
  return raced ? { ok: true, value: watchLinkOf(raced) } : { ok: false, status: 409, message: 'Try again.' };
}

/** When the member's address is already registered for the show (by someone else's row), theirs gets a placeholder address (never emailed). */
const placeholderOf = (m: IMembership): string => `member-${String(m._id)}@members.cue.invalid`;

/** A member's own registrant; null when that address is taken in this webinar (the unique webinar + email index). */
async function createMemberRegistrant(w: IWebinar, m: IMembership, email: string): Promise<IRegistrant | null> {
  const nonce = newNonce();
  try {
    const r = await Registrant.create({
      webinarId: w._id, sessionId: w.sessionId, userId: w.userId, email, name: m.name || m.email.split('@')[0], answers: [],
      consentAt: new Date(), consentText: CONSENT_TEXT, nonce, tokenHash: hashWatchToken(watchToken(watchSecret(), nonce)), source: 'member', memberId: m._id,
    });
    await Webinar.updateOne({ _id: w._id }, { $inc: { registered: 1 } });
    return r;
  } catch (e) {
    if ((e as { code?: number }).code !== 11000) throw e;
    return null;
  }
}

/**
 * "Email me my member link": the creator's page (publicId) or a members-only
 * registration page (webinar publicId). Sent only to an address with a live
 * membership of that creator, at most once per 10 minutes; the answer is the
 * same either way, so nobody learns who is a member.
 */
export async function emailMemberLink(where: { creator?: unknown; webinar?: unknown }, email: unknown): Promise<void> {
  const addr = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 200) : '';
  if (!addr.includes('@')) return;
  let creatorId: mongoose.Types.ObjectId | null = null;
  if (where.creator) creatorId = (await findByPublicId(where.creator))?.userId ?? null;
  else if (typeof where.webinar === 'string') creatorId = (await findWebinarByPublicId(where.webinar.slice(0, 64)))?.userId ?? null;
  if (!creatorId) return;
  const cutoff = new Date(Date.now() - 10 * 60_000);
  const m = await Membership.findOneAndUpdate(
    { userId: creatorId, email: addr, status: { $in: ['active', 'past_due'] }, $or: [{ linkSentAt: { $exists: false } }, { linkSentAt: { $lt: cutoff } }] },
    { $set: { linkSentAt: new Date() } }, { new: true, sort: { createdAt: -1 } },
  );
  if (m) await sendMemberMail(m, 'link');
}
