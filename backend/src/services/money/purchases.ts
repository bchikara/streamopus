import mongoose from 'mongoose';
import Product, { type IProduct } from '../../models/Product';
import Purchase, { type IPurchase } from '../../models/Purchase';
import { paymentsConfig } from '../../config/payments';
import { getPresignedDownloadUrl } from '../r2Service';
import { sendEmail } from '../emailService';
import { purchaseLinksMail, purchaseMail, type PurchaseMailKind } from '../email/templates/purchases';
import { connectClient, sellingAccount } from '../payments/payoutAccounts';
import { holdOf } from '../trust/holds';
import { logger } from '../../utils/logger';
import { open, seal } from '../../utils/secretBox';
import { platformFee, stepTip, type TipSignal, type TipStatus } from '../../utils/payments/tipRules';
import { downloadName, downloadsLeft } from '../../utils/payments/productRules';
import { priceText } from '../../utils/payments/ticketRules';
import { creatorName, frontend } from './creatorMoney';
import { hashMemberKey, looksLikeMemberKey, newMemberKey } from './memberships';
import { createProductCheckout, refundPurchase } from './moneyStripe';
import { findProductByPublicId, productPageUrl, videoKeyOf, type Result } from './products';

/**
 * Buying a product or pay-per-view, and what the buyer gets. A purchase row
 * is written first with a fresh buyer key (only its SHA-256 kept, plus a
 * sealed copy to email it again), then a Checkout on the creator's account
 * at the stored price. Only Stripe's events make it paid; then the buyer is
 * emailed their own link (/buy/<key>), the way member links work. The link
 * hands out short-lived signed R2 links only while the purchase is paid:
 * a download counts against the buyer's cap (one conditional increment, so
 * two tabs cannot both take the last one); a refund or dispute ends access.
 */

const CHECKOUT_MS = 30 * 60_000;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[A-Za-z]{2,}$/;
/** A download link works this long; the buyer asks for a new one each time (and each counts). */
export const DOWNLOAD_LINK_SEC = 5 * 60;
/** A watch link works this long; the player asks again when it runs out. */
export const WATCH_LINK_SEC = 20 * 60;

export const purchasePageUrl = (key: string): string => `${frontend()}/buy/${key}`;
const no = (status: number, message: string): { ok: false; status: number; message: string } => ({ ok: false, status, message });

export interface PublicProduct {
  publicId: string; title: string; description: string; creator: string; kind: IProduct['kind'];
  price: number; currency: string; priceText: string; open: boolean; file: { label: string; size: number } | null; downloadCap: number;
}

/** GET /api/money/public/products/:publicId: what a visitor may see, never the file or its key. */
export async function publicProduct(publicId: unknown): Promise<PublicProduct | null> {
  const p = await findProductByPublicId(publicId);
  if (!p || p.archivedAt || await holdOf({ ownerId: p.userId })) return null;
  const account = await sellingAccount(p.userId);
  const playable = p.kind === 'video' ? Boolean(await videoKeyOf(p)) : Boolean(p.file);
  return {
    publicId: p.publicId, title: p.title, description: p.description, creator: await creatorName(p.userId), kind: p.kind,
    price: p.price, currency: p.currency, priceText: priceText(p.price, p.currency), open: Boolean(account) && playable,
    file: p.file ? { label: p.file.label, size: p.file.size } : null, downloadCap: p.downloadCap,
  };
}

export type StartPurchase = { ok: true; url: string; key: string } | { ok: false; status: number; message: string };

/** POST /api/money/public/products/:publicId/buy {email}: the price comes from the stored product, never the request. */
export async function startPurchase(publicId: unknown, body: Record<string, unknown>): Promise<StartPurchase> {
  const p = await findProductByPublicId(publicId);
  if (!p || p.archivedAt || await holdOf({ ownerId: p.userId })) return no(404, 'This product is not for sale.');
  const account = await sellingAccount(p.userId);
  if (!account) return no(409, 'This product is not on sale right now.');
  if (p.kind === 'video' ? !(await videoKeyOf(p)) : !p.file) return no(409, 'This product is not on sale right now.');
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!EMAIL.test(email) || email.length > 200) return no(400, 'Enter a valid email address. Your link goes there.');
  const cfg = await paymentsConfig();
  const fee = platformFee(p.price, cfg.productFeePercent ?? 5);
  const key = newMemberKey();
  const _id = new mongoose.Types.ObjectId();
  const expiresAt = Date.now() + CHECKOUT_MS;
  await Purchase.create({
    _id, productId: p._id, userId: p.userId, email, accountId: account, checkoutSessionId: `pending:${String(_id)}`, status: 'pending',
    amount: p.price, fee, currency: p.currency, downloadCap: p.downloadCap, sessionId: p.sessionId ?? null,
    keyHash: hashMemberKey(key), keySealed: seal(key, 'platform-tokens'), expiresAt: new Date(expiresAt),
  });
  try {
    const cs = await createProductCheckout(await connectClient(), account, {
      purchaseId: String(_id), title: p.title, creatorName: await creatorName(p.userId), price: p.price, currency: p.currency, fee, email, expiresAt,
      successUrl: `${frontend()}/buy/thanks?p=${p.publicId}`, cancelUrl: `${productPageUrl(p.publicId)}?buy=cancelled`,
    });
    await Purchase.updateOne({ _id, status: 'pending' }, { $set: { checkoutSessionId: cs.id } });
    return { ok: true, url: cs.url, key };
  } catch (e) {
    await Purchase.updateOne({ _id, status: 'pending' }, { $set: { status: 'failed', endedAt: new Date() } });
    throw e;
  }
}

async function mail(pu: IPurchase, kind: PurchaseMailKind): Promise<void> {
  const row = await Purchase.findById(pu._id).select('+keySealed');
  const p = await Product.findById(pu.productId).select('title kind').lean<{ title: string; kind: IProduct['kind'] }>();
  if (!row?.keySealed || !p) return;
  const out = purchaseMail({ kind, creator: await creatorName(pu.userId), title: p.title, price: priceText(pu.amount, pu.currency), what: p.kind, link: purchasePageUrl(open(row.keySealed, 'platform-tokens')) });
  await sendEmail({ kind: kind === 'access' ? 'purchase_access' : 'purchase_refunded', to: pu.email, ...out });
}

/** Once paid, the buyer's link goes out once (claim `deliveredAt`); a refund tells them access ended. */
async function notify(pu: IPurchase, next: TipStatus): Promise<void> {
  if (next === 'paid' && !pu.deliveredAt) {
    const claimed = await Purchase.updateOne({ _id: pu._id, deliveredAt: { $exists: false } }, { $set: { deliveredAt: new Date() } });
    if (claimed.modifiedCount === 1) await mail(pu, 'access');
  }
  if (next === 'refunded') await mail(pu, 'refunded');
}

export type PurchaseOutcome = 'applied' | 'ignored' | 'wrong-account';

/** One signal from Stripe, applied only if the row is still in the state read (the webhook and a retry cannot both win). */
export async function applyPurchaseSignal(pu: IPurchase, signal: TipSignal, from: { account?: string; paymentIntentId?: string }): Promise<PurchaseOutcome> {
  if (from.account !== pu.accountId) return 'wrong-account';
  if (from.paymentIntentId && pu.paymentIntentId && from.paymentIntentId !== pu.paymentIntentId) return 'ignored';
  const step = stepTip(pu.status, signal);
  if (!step) return 'ignored';
  const now = new Date();
  const set: Record<string, unknown> = { status: step.next };
  if (step.next === 'paid' && !pu.paidAt) set.paidAt = now;
  if (from.paymentIntentId && !pu.paymentIntentId) set.paymentIntentId = from.paymentIntentId;
  if (['expired', 'failed', 'refunded'].includes(step.next)) set.endedAt = now;
  const r = await Purchase.updateOne({ _id: pu._id, status: pu.status }, { $set: set });
  if (r.modifiedCount !== 1) return 'ignored';
  await notify(pu, step.next).catch((e: Error) => logger.warn('Purchase email failed', { purchaseId: String(pu._id), error: e.message }));
  return 'applied';
}

/** The purchase an event is about: by Stripe's checkout id, else its payment intent, else our metadata on a row still waiting for its checkout id. */
export async function findPurchase(keys: { checkoutSessionId?: string; purchaseId?: string; paymentIntentId?: string }): Promise<IPurchase | null> {
  if (keys.checkoutSessionId) {
    const byCs = await Purchase.findOne({ checkoutSessionId: keys.checkoutSessionId });
    if (byCs) return byCs;
  }
  if (keys.paymentIntentId) {
    const byPi = await Purchase.findOne({ paymentIntentId: keys.paymentIntentId });
    if (byPi) return byPi;
  }
  if (keys.purchaseId && mongoose.Types.ObjectId.isValid(keys.purchaseId)) return Purchase.findOne({ _id: keys.purchaseId, checkoutSessionId: `pending:${keys.purchaseId}` });
  return null;
}

async function byKey(key: unknown): Promise<IPurchase | null> {
  if (!looksLikeMemberKey(key)) return null;
  return Purchase.findOne({ keyHash: hashMemberKey(key) });
}

export interface PurchaseView {
  title: string; creator: string; kind: IProduct['kind']; price: string; status: TipStatus; access: boolean;
  downloadsLeft: number; downloadCap: number; file: { label: string; size: number } | null; productPage: string;
}

/** GET /api/money/purchase/:key: the buyer's page. A checkout never opened is nobody's page. */
export async function purchaseView(key: unknown): Promise<PurchaseView | null> {
  const pu = await byKey(key);
  if (!pu || pu.checkoutSessionId.startsWith('pending:') || await holdOf({ ownerId: pu.userId })) return null;
  const p = await Product.findById(pu.productId);
  if (!p) return null;
  return {
    title: p.title, creator: await creatorName(pu.userId), kind: p.kind, price: priceText(pu.amount, pu.currency), status: pu.status,
    access: pu.status === 'paid', downloadsLeft: downloadsLeft(pu), downloadCap: pu.downloadCap,
    file: p.file ? { label: p.file.label, size: p.file.size } : null, productPage: productPageUrl(p.publicId),
  };
}

async function opened(key: unknown, kind: IProduct['kind']): Promise<Result<{ pu: IPurchase; p: IProduct }>> {
  const pu = await byKey(key);
  if (!pu || await holdOf({ ownerId: pu.userId })) return no(404, 'This link does not work.');
  if (pu.status !== 'paid') return no(403, pu.status === 'pending' ? 'Your payment is still being confirmed. Try again in a minute.' : 'This purchase no longer gives access.');
  const p = await Product.findById(pu.productId);
  if (!p || p.kind !== kind) return no(404, 'This link does not work.');
  return { ok: true, value: { pu, p } };
}

/**
 * POST /api/money/purchase/:key/download: one signed link, a few minutes
 * long, saved under the product's name. Counted first with one conditional
 * increment (still paid, still under the cap), so the cap holds under races.
 */
export async function downloadLink(key: unknown): Promise<Result<{ url: string; left: number }>> {
  const o = await opened(key, 'file');
  if (!o.ok) return o;
  const { pu, p } = o.value;
  if (!p.file) return no(404, 'This file is no longer available.');
  const took = await Purchase.findOneAndUpdate(
    { _id: pu._id, status: 'paid', $expr: { $lt: ['$downloads', '$downloadCap'] } },
    { $inc: { downloads: 1 } }, { new: true },
  );
  if (!took) return no(429, `You have used all ${pu.downloadCap} downloads. Ask ${await creatorName(pu.userId)} if you need more.`);
  const url = await getPresignedDownloadUrl(p.file.key, DOWNLOAD_LINK_SEC, downloadName(p.title, p.file.ext));
  return { ok: true, value: { url, left: downloadsLeft(took) } };
}

/** POST /api/money/purchase/:key/watch: a signed link to play (not counted; it expires, the player asks again). */
export async function watchLink(key: unknown): Promise<Result<{ url: string; expiresIn: number }>> {
  const o = await opened(key, 'video');
  if (!o.ok) return o;
  const fileKey = await videoKeyOf(o.value.p);
  if (!fileKey) return no(404, 'This video is not available right now.');
  return { ok: true, value: { url: await getPresignedDownloadUrl(fileKey, WATCH_LINK_SEC), expiresIn: WATCH_LINK_SEC } };
}

/**
 * "Email me my links" on a product page: every paid purchase of that address
 * from that product's creator, at most once per 10 minutes per purchase; the
 * answer is the same either way, so nobody learns who bought what.
 */
export async function emailPurchaseLinks(publicId: unknown, email: unknown): Promise<void> {
  const addr = typeof email === 'string' ? email.trim().toLowerCase().slice(0, 200) : '';
  if (!EMAIL.test(addr)) return;
  const p = await findProductByPublicId(publicId);
  if (!p) return;
  const cutoff = new Date(Date.now() - 10 * 60_000);
  const rows = await Purchase.find({ userId: p.userId, email: addr, status: 'paid', $or: [{ linkSentAt: { $exists: false } }, { linkSentAt: { $lt: cutoff } }] }).select('+keySealed').limit(20);
  const items: Array<{ title: string; link: string }> = [];
  for (const r of rows) {
    const claimed = await Purchase.updateOne({ _id: r._id, $or: [{ linkSentAt: { $exists: false } }, { linkSentAt: { $lt: cutoff } }] }, { $set: { linkSentAt: new Date() } });
    if (claimed.modifiedCount !== 1) continue;
    const prod = await Product.findById(r.productId).select('title').lean<{ title: string }>();
    items.push({ title: prod?.title ?? 'Your purchase', link: purchasePageUrl(open(r.keySealed, 'platform-tokens')) });
  }
  if (!items.length) return;
  await sendEmail({ kind: 'purchase_links', to: addr, ...purchaseLinksMail({ creator: await creatorName(p.userId), items }) });
}

export interface PurchaseRow {
  id: string; at: number; product: string; email: string; amount: number; fee: number; currency: string;
  status: TipStatus; downloads: number; downloadCap: number; refundable: boolean;
}

/** GET /api/money/purchases: the creator's sales (paid, refunded, disputed; newest first). */
export async function purchasesOf(userId: string): Promise<PurchaseRow[]> {
  const uid = new mongoose.Types.ObjectId(userId);
  const rows = await Purchase.find({ userId: uid, status: { $in: ['paid', 'refunded', 'disputed'] } }).sort({ createdAt: -1 }).limit(100);
  const titles = new Map((await Product.find({ userId: uid }).select('title').lean<Array<{ _id: unknown; title: string }>>()).map((p) => [String(p._id), p.title]));
  return rows.map((r) => ({
    id: String(r._id), at: (r.paidAt ?? r.createdAt).getTime(), product: titles.get(String(r.productId)) ?? 'Product', email: r.email,
    amount: r.amount, fee: r.fee, currency: r.currency, status: r.status, downloads: r.downloads, downloadCap: r.downloadCap,
    refundable: r.status === 'paid' && Boolean(r.paymentIntentId),
  }));
}

/** POST /api/money/purchases/:id/refund: in full through Stripe (Cue's fee returned); access ends at once. */
export async function refundPurchaseOf(userId: string, id: string): Promise<Result<string>> {
  if (!mongoose.Types.ObjectId.isValid(id)) return no(404, 'Purchase not found.');
  const pu = await Purchase.findOne({ _id: id, userId: new mongoose.Types.ObjectId(userId) });
  if (!pu) return no(404, 'Purchase not found.');
  if (pu.status !== 'paid' || !pu.paymentIntentId) return no(409, 'Only a paid purchase can be refunded.');
  const status = await refundPurchase(await connectClient(), pu.accountId, pu.paymentIntentId, String(pu._id));
  await applyPurchaseSignal(pu, { kind: 'refunded', full: true }, { account: pu.accountId, paymentIntentId: pu.paymentIntentId });
  return { ok: true, value: status };
}

/** Checkouts nobody finished (the retention sweep, in case Stripe's event was missed). */
export async function expireStalePurchases(now = Date.now()): Promise<number> {
  const r = await Purchase.updateMany({ status: 'pending', expiresAt: { $lt: new Date(now - 60 * 60_000) } }, { $set: { status: 'expired', endedAt: new Date(now) } });
  return r.modifiedCount;
}
