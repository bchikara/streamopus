import crypto from 'crypto';
import mongoose from 'mongoose';
import MemberTier, { type IMemberTier } from '../../models/MemberTier';
import Membership, { type IMembership } from '../../models/Membership';
import { paymentsConfig } from '../../config/payments';
import { MAX_TIERS, sanitizeTier, type TierInput } from '../../utils/payments/memberRules';
import { priceText } from '../../utils/payments/ticketRules';
import { connectClient, sellingAccount } from '../payments/payoutAccounts';
import { holdOf } from '../trust/holds';
import { cleanLine } from '../streamChat/sanitize';
import { creatorName, creatorPageUrl, findByPublicId, frontend } from './creatorMoney';
import { createMemberCheckout } from './moneyStripe';
import { seal } from '../../utils/secretBox';

/**
 * Membership tiers (the creator's) and joining one (the fan's). Joining
 * writes a pending row with a fresh member key (only its SHA-256 kept), then
 * a subscription Checkout on the creator's account; the key goes back to the
 * joining browser only, and by email once Stripe says the first payment
 * went through (services/money/moneyWebhook.ts). The price always comes from
 * the stored tier, never from the request.
 */

const CHECKOUT_MS = 30 * 60_000;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,}$/;

export const hashMemberKey = (key: string): string => crypto.createHash('sha256').update(key, 'utf8').digest('hex');
export const newMemberKey = (): string => crypto.randomBytes(24).toString('base64url');
export const looksLikeMemberKey = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{32}$/.test(v);
export const memberPageUrl = (key: string): string => `${frontend()}/members/${key}`;

export interface TierView { id: string; name: string; price: number; currency: string; priceText: string; perks: string; archived: boolean; members: number }

async function viewOf(t: IMemberTier): Promise<TierView> {
  const members = await Membership.countDocuments({ tierId: t._id, status: { $in: ['active', 'past_due'] } });
  return { id: String(t._id), name: t.name, price: t.price, currency: t.currency, priceText: priceText(t.price, t.currency), perks: t.perks, archived: Boolean(t.archivedAt), members };
}

export async function tiersOf(userId: string): Promise<TierView[]> {
  const rows = await MemberTier.find({ userId: new mongoose.Types.ObjectId(userId) }).sort({ archivedAt: 1, price: 1 });
  return Promise.all(rows.map(viewOf));
}

export async function createTier(userId: string, body: unknown): Promise<TierView | string> {
  const uid = new mongoose.Types.ObjectId(userId);
  if (await MemberTier.countDocuments({ userId: uid, archivedAt: null }) >= MAX_TIERS) return `Up to ${MAX_TIERS} tiers.`;
  const t = sanitizeTier(body, null);
  if (typeof t === 'string') return t;
  return viewOf(await MemberTier.create({ userId: uid, ...t }));
}

/** PATCH a tier; one with members keeps its price. `archived: true|false` hides it from new members or shows it again. */
export async function updateTier(userId: string, tierId: string, body: unknown): Promise<TierView | string | null> {
  if (!mongoose.Types.ObjectId.isValid(tierId)) return null;
  const t = await MemberTier.findOne({ _id: tierId, userId: new mongoose.Types.ObjectId(userId) });
  if (!t) return null;
  const b = body && typeof body === 'object' && !Array.isArray(body) ? { ...(body as Record<string, unknown>) } : {};
  const archived = b.archived;
  delete b.archived;
  if (archived !== undefined && typeof archived !== 'boolean') return 'archived is on or off.';
  const set: Record<string, unknown> = {};
  if (Object.keys(b).length) {
    const members = await Membership.exists({ tierId: t._id, status: { $in: ['active', 'past_due', 'pending'] } });
    const prev: TierInput = { name: t.name, price: t.price, currency: t.currency as TierInput['currency'], perks: t.perks };
    const next = sanitizeTier(b, prev, Boolean(members));
    if (typeof next === 'string') return next;
    Object.assign(set, next);
  }
  if (archived === false && t.archivedAt && await MemberTier.countDocuments({ userId: t.userId, archivedAt: null }) >= MAX_TIERS) return `Up to ${MAX_TIERS} tiers.`;
  if (archived !== undefined) set.archivedAt = archived ? new Date() : null;
  const saved = await MemberTier.findOneAndUpdate({ _id: t._id }, { $set: set }, { new: true });
  return saved ? viewOf(saved) : null;
}

export type StartJoin = { ok: true; url: string; key: string } | { ok: false; status: number; message: string };

/** POST /api/money/public/:publicId/members {tierId, email, name?} */
export async function startJoin(publicId: unknown, body: Record<string, unknown>): Promise<StartJoin> {
  const m = await findByPublicId(publicId);
  if (!m || await holdOf({ ownerId: m.userId })) return { ok: false, status: 404, message: 'This page does not exist.' };
  const account = m.members?.enabled ? await sellingAccount(m.userId) : null;
  if (!account) return { ok: false, status: 409, message: 'Memberships are not open right now.' };
  const tierId = typeof body.tierId === 'string' && mongoose.Types.ObjectId.isValid(body.tierId) ? body.tierId : null;
  const tier = tierId ? await MemberTier.findOne({ _id: tierId, userId: m.userId, archivedAt: null }) : null;
  if (!tier) return { ok: false, status: 404, message: 'That tier is not offered any more.' };
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!EMAIL.test(email) || email.length > 200) return { ok: false, status: 400, message: 'Enter a valid email address.' };
  const cfg = await paymentsConfig();
  const key = newMemberKey();
  const _id = new mongoose.Types.ObjectId();
  const expiresAt = Date.now() + CHECKOUT_MS;
  await Membership.create({
    _id, userId: m.userId, tierId: tier._id, email, name: cleanLine(body.name, 60), accountId: account,
    checkoutSessionId: `pending:${String(_id)}`, status: 'pending', amount: tier.price, currency: tier.currency, feePercent: cfg.memberFeePercent ?? 5,
    keyHash: hashMemberKey(key), keySealed: seal(key, 'platform-tokens'), expiresAt: new Date(expiresAt),
  });
  try {
    const cs = await createMemberCheckout(await connectClient(), account, {
      membershipId: String(_id), tierName: tier.name, creatorName: await creatorName(m.userId), price: tier.price, currency: tier.currency,
      feePercent: cfg.memberFeePercent ?? 5, email, expiresAt,
      successUrl: `${frontend()}/members/welcome?c=${m.publicId}`, cancelUrl: `${creatorPageUrl(m.publicId)}?join=cancelled`,
    });
    await Membership.updateOne({ _id, status: 'pending' }, { $set: { checkoutSessionId: cs.id } });
    return { ok: true, url: cs.url, key };
  } catch (e) {
    await Membership.updateOne({ _id, status: 'pending' }, { $set: { status: 'expired', endedAt: new Date() } });
    throw e;
  }
}

/** A member by the key in their link (and only that). */
export async function membershipByKey(key: unknown): Promise<IMembership | null> {
  if (!looksLikeMemberKey(key)) return null;
  return Membership.findOne({ keyHash: hashMemberKey(key) });
}

export interface MemberRow { id: string; name: string; email: string; tier: string; status: string; since: number | null; renews: number | null; ending: boolean }

/** The creator's members (newest first; pending joins left out). */
export async function membersOf(userId: string): Promise<{ members: MemberRow[]; active: number }> {
  const uid = new mongoose.Types.ObjectId(userId);
  const rows = await Membership.find({ userId: uid, status: { $ne: 'pending' } }).sort({ createdAt: -1 }).limit(200);
  const tiers = new Map((await MemberTier.find({ userId: uid }).select('name').lean<Array<{ _id: unknown; name: string }>>()).map((t) => [String(t._id), t.name]));
  const active = await Membership.countDocuments({ userId: uid, status: { $in: ['active', 'past_due'] } });
  return {
    active,
    members: rows.map((r) => ({
      id: String(r._id), name: r.name, email: r.email, tier: tiers.get(String(r.tierId)) ?? 'Tier', status: r.status,
      since: r.startedAt?.getTime() ?? null, renews: r.currentPeriodEnd?.getTime() ?? null, ending: r.cancelAtPeriodEnd,
    })),
  };
}

/** Joins nobody finished: their rows close after the checkout's time (retention sweep). */
export async function expireStaleJoins(now = Date.now()): Promise<number> {
  const r = await Membership.updateMany({ status: 'pending', subscriptionId: { $exists: false }, expiresAt: { $lt: new Date(now - 60 * 60_000) } }, { $set: { status: 'expired', endedAt: new Date(now) } });
  return r.modifiedCount;
}
