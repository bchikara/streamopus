import mongoose from 'mongoose';
import { env } from '../../config/env';
import { paymentsConfig } from '../../config/payments';
import CreatorMoney, { type ICreatorMoney } from '../../models/CreatorMoney';
import MemberTier from '../../models/MemberTier';
import User from '../../models/User';
import { priceText } from '../../utils/payments/ticketRules';
import { sanitizeTipSettings, tipSettingsOf, type TipSettings } from '../../utils/payments/tipRules';
import { sellingAccount } from '../payments/payoutAccounts';
import { viewingAs } from '../../startup/readOnlyGuard';
import { holdOf } from '../trust/holds';

/**
 * A creator's money settings and their public page (/tip/<publicId>: tip
 * form and membership tiers, Ko-fi and Buy Me a Coffee's one page). The page
 * answers only what a visitor may see: name, tip presets, live tiers, and
 * whether money can be taken now (selling set up and the creator's Stripe
 * account able to take card payments).
 */

export const frontend = (): string => env.FRONTEND_URL.split(',')[0].trim().replace(/\/$/, '');
export const creatorPageUrl = (publicId: string): string => `${frontend()}/tip/${publicId}`;

const PUBLIC_ID = /^[A-Za-z0-9_-]{8,32}$/;

/** The row, made on first use (a race ends with the same row). Staff viewing as the person get an unsaved one. */
export async function moneyOf(userId: string | mongoose.Types.ObjectId): Promise<ICreatorMoney> {
  const uid = new mongoose.Types.ObjectId(String(userId));
  const found = await CreatorMoney.findOne({ userId: uid });
  if (found) return found;
  if (viewingAs()) return new CreatorMoney({ userId: uid });
  try {
    return await CreatorMoney.create({ userId: uid });
  } catch (e) {
    if ((e as { code?: number }).code !== 11000) throw e;
    const again = await CreatorMoney.findOne({ userId: uid });
    if (!again) throw e;
    return again;
  }
}

export async function findByPublicId(publicId: unknown): Promise<ICreatorMoney | null> {
  if (typeof publicId !== 'string' || !PUBLIC_ID.test(publicId)) return null;
  return CreatorMoney.findOne({ publicId });
}

export const creatorName = async (userId: mongoose.Types.ObjectId): Promise<string> =>
  (await User.findById(userId).select('name').lean<{ name?: string }>())?.name || 'This creator';

export interface PublicTier { id: string; name: string; price: number; currency: string; priceText: string; perks: string }

export async function liveTiers(userId: mongoose.Types.ObjectId): Promise<PublicTier[]> {
  const rows = await MemberTier.find({ userId, archivedAt: null }).sort({ price: 1 }).lean<Array<{ _id: unknown; name: string; price: number; currency: string; perks: string }>>();
  return rows.map((t) => ({ id: String(t._id), name: t.name, price: t.price, currency: t.currency, priceText: priceText(t.price, t.currency), perks: t.perks }));
}

export interface CreatorPage {
  publicId: string; name: string;
  /** Money can be taken now. */
  open: boolean;
  tips: { on: boolean; currency: string; presets: number[] };
  members: { on: boolean; tiers: PublicTier[] };
}

/** The public page, or null when it does not exist or the creator is suspended. */
export async function creatorPage(publicId: unknown): Promise<CreatorPage | null> {
  const m = await findByPublicId(publicId);
  if (!m) return null;
  if (await holdOf({ ownerId: m.userId })) return null;
  const tips = tipSettingsOf(m.tips);
  const account = await sellingAccount(m.userId);
  const tiers = m.members?.enabled ? await liveTiers(m.userId) : [];
  return {
    publicId: m.publicId, name: await creatorName(m.userId), open: Boolean(account),
    tips: { on: tips.enabled, currency: tips.currency, presets: tips.presets },
    members: { on: Boolean(m.members?.enabled) && tiers.length > 0, tiers },
  };
}

/** What a watch page or embed shows: the creator's page id when tips or members are on and money can be taken. */
export async function tipLinkFor(userId: mongoose.Types.ObjectId): Promise<{ publicId: string; tips: boolean; members: boolean } | null> {
  const m = await CreatorMoney.findOne({ userId }).lean<{ publicId: string; tips?: Partial<TipSettings>; members?: { enabled?: boolean } }>();
  if (!m || (!m.tips?.enabled && !m.members?.enabled)) return null;
  if (!(await sellingAccount(userId))) return null;
  return { publicId: m.publicId, tips: Boolean(m.tips?.enabled), members: Boolean(m.members?.enabled) };
}

export interface MoneySettingsView {
  publicId: string; pageUrl: string; setUp: boolean; ready: boolean;
  tipFeePercent: number; memberFeePercent: number;
  tips: TipSettings; members: { enabled: boolean };
}

export async function settingsView(userId: string): Promise<MoneySettingsView> {
  const [m, cfg] = await Promise.all([moneyOf(userId), paymentsConfig()]);
  const ready = Boolean(await sellingAccount(userId));
  return {
    publicId: m.publicId, pageUrl: creatorPageUrl(m.publicId), setUp: cfg.configured, ready,
    tipFeePercent: cfg.tipFeePercent ?? 5, memberFeePercent: cfg.memberFeePercent ?? 5,
    tips: tipSettingsOf(m.tips), members: { enabled: Boolean(m.members?.enabled) },
  };
}

/** PATCH {tips?, members?: {enabled}}; turning either on needs selling set up and a connected Stripe account. */
export async function updateSettings(userId: string, body: unknown): Promise<MoneySettingsView | string> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Send {tips, members}.';
  const b = body as Record<string, unknown>;
  if (Object.keys(b).some((k) => k !== 'tips' && k !== 'members')) return 'Only tips and members can be changed.';
  const m = await moneyOf(userId);
  const set: Record<string, unknown> = {};
  if (b.tips !== undefined) {
    const t = sanitizeTipSettings(b.tips, tipSettingsOf(m.tips));
    if (typeof t === 'string') return t;
    set.tips = t;
  }
  if (b.members !== undefined) {
    const mb = b.members as Record<string, unknown> | null;
    if (!mb || typeof mb !== 'object' || typeof mb.enabled !== 'boolean' || Object.keys(mb).some((k) => k !== 'enabled')) return 'Send members as {enabled}.';
    set['members.enabled'] = mb.enabled;
  }
  const turningOn = (set.tips as TipSettings | undefined)?.enabled === true || set['members.enabled'] === true;
  if (turningOn) {
    const cfg = await paymentsConfig();
    if (!cfg.configured) return 'Tips and memberships are coming soon to Cue.';
    if (!(await sellingAccount(userId))) return 'Connect Stripe in Settings > Get paid first. Money goes straight to your own Stripe account.';
  }
  await CreatorMoney.updateOne({ _id: m._id }, { $set: set });
  return settingsView(userId);
}
