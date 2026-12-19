import { apiUrl, hostFetch } from '@/components/tape/webinar/api';
import { failureOfResponse } from '@/lib/net/loadError';
import type { Answer } from './api';

/**
 * Products, pay-per-view and revenue over REST (backend
 * controllers/productController.ts). Public calls send no sign-in; the
 * creator's calls go through hostFetch. Amounts are cents and are only ever
 * requests: the server charges the stored product's price.
 */

export interface ProductView {
  id: string; publicId: string; pageUrl: string; kind: 'file' | 'video'; title: string; description: string;
  price: number; currency: string; priceText: string; downloadCap: number; archived: boolean;
  file: { name: string; size: number; label: string } | null; source: { type: string; name: string } | null;
  sold: number; refunded: number;
}
export interface SourceOption { type: 'export' | 'replay'; id: string; name: string; at: number }
export interface PurchaseRow {
  id: string; at: number; product: string; email: string; amount: number; fee: number; currency: string;
  status: string; downloads: number; downloadCap: number; refundable: boolean;
}
export interface PublicProduct {
  publicId: string; title: string; description: string; creator: string; kind: 'file' | 'video';
  price: number; currency: string; priceText: string; open: boolean; file: { label: string; size: number } | null; downloadCap: number;
}
export interface PurchaseView {
  title: string; creator: string; kind: 'file' | 'video'; price: string; status: string; access: boolean;
  downloadsLeft: number; downloadCap: number; file: { label: string; size: number } | null; productPage: string;
}

export interface Totals { count: number; gross: number; fees: number; refunds: number; net: number }
export interface Breakdown { key: string; totals: Totals }
export type RevenueSource = 'tickets' | 'tips' | 'memberships' | 'products';
/** One month's gross and net, and the net of each source (a refund can make one negative). */
export interface MonthTotals { month: string; gross: number; net: number; sources: Record<RevenueSource, number> }
export interface CurrencyReport { currency: string; totals: Totals; bySource: Breakdown[]; byShow: Breakdown[]; byProduct: Breakdown[]; byMonth: MonthTotals[] }
export interface MemberStats { currency: string; mrr: number; active: number; joined: number; ended: number; churnRate: number | null }
export interface RevenueView { range: { from: number; to: number }; currencies: CurrencyReport[]; members: MemberStats[]; shows: Record<string, string>; products: Record<string, string>; everSold: boolean }

const JSON_HEADERS = { 'Content-Type': 'application/json' };

async function answer<T>(r: Response, pick: (b: Record<string, unknown>) => T | undefined, fallback: string): Promise<Answer<T>> {
  const b = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  const v = r.ok ? pick(b) : undefined;
  if (v !== undefined) return { ok: true, value: v };
  const msg = typeof b.message === 'string' ? b.message : r.status === 429 ? 'Too many tries. Wait a little and try again.' : fallback;
  return { ok: false, message: msg };
}

const post = (path: string, body: unknown = {}) => fetch(apiUrl(path), { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
const enc = encodeURIComponent;

export function fileSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export async function loadPublicProduct(publicId: string): Promise<PublicProduct> {
  const r = await fetch(apiUrl(`/api/money/public/products/${enc(publicId)}`), { cache: 'no-store' });
  if (!r.ok) throw failureOfResponse(r);
  return ((await r.json()) as { product: PublicProduct }).product;
}

export async function startPurchase(publicId: string, email: string): Promise<Answer<{ url: string; key: string }>> {
  return answer(await post(`/api/money/public/products/${enc(publicId)}/buy`, { email }),
    (b) => (typeof b.url === 'string' && typeof b.key === 'string' ? { url: b.url, key: b.key } : undefined), 'The purchase did not start. Try again.');
}

export async function askPurchaseLinks(publicId: string, email: string): Promise<Answer<string>> {
  return answer(await post(`/api/money/public/products/${enc(publicId)}/links`, { email }), (b) => (typeof b.message === 'string' ? b.message : undefined), 'That did not go through. Try again.');
}

const KEY_NAME = (publicId: string) => `cue-buy-key:${publicId}`;
/** The buying tab keeps the key so the thank-you page can open the purchase (the email has it too). */
export function rememberPurchaseKey(publicId: string, key: string): void {
  try { sessionStorage.setItem(KEY_NAME(publicId), key); } catch { /* storage off: the email still has the link */ }
}
export function purchaseKeyFor(publicId: string): string | null {
  try { return sessionStorage.getItem(KEY_NAME(publicId)); } catch { return null; }
}

export async function loadPurchase(key: string): Promise<PurchaseView> {
  const r = await fetch(apiUrl(`/api/money/purchase/${enc(key)}`), { cache: 'no-store' });
  if (!r.ok) throw failureOfResponse(r);
  return ((await r.json()) as { purchase: PurchaseView }).purchase;
}

export async function downloadLink(key: string): Promise<Answer<{ url: string; left: number }>> {
  return answer(await post(`/api/money/purchase/${enc(key)}/download`), (b) => (typeof b.url === 'string' ? { url: b.url, left: Number(b.left ?? 0) } : undefined), 'The download did not start. Try again.');
}

export async function watchLink(key: string): Promise<Answer<{ url: string; expiresIn: number }>> {
  return answer(await post(`/api/money/purchase/${enc(key)}/watch`), (b) => (typeof b.url === 'string' ? { url: b.url, expiresIn: Number(b.expiresIn ?? 0) } : undefined), 'The video did not open. Try again.');
}

async function hostJson<T>(path: string, pick: (b: Record<string, unknown>) => T): Promise<T> {
  const r = await hostFetch(path, { cache: 'no-store' });
  if (!r.ok) throw failureOfResponse(r);
  return pick((await r.json()) as Record<string, unknown>);
}

export interface ProductsList { products: ProductView[]; maxFileMb: number; feePercent: number }
export const loadProducts = () => hostJson('/api/money/products', (b): ProductsList => ({ products: b.products as ProductView[], maxFileMb: Number(b.maxFileMb ?? 500), feePercent: Number(b.feePercent ?? 5) }));
export const loadSources = () => hostJson('/api/money/products/sources', (b) => b.sources as SourceOption[]);
export const loadPurchases = () => hostJson('/api/money/purchases', (b) => b.purchases as PurchaseRow[]);
export const loadRevenue = (from: number, to: number) => hostJson(`/api/money/revenue?from=${from}&to=${to}`, (b) => b.revenue as RevenueView);
export const revenueCsvPath = (from: number, to: number) => `/api/money/revenue.csv?from=${from}&to=${to}`;

async function hostSend<T>(path: string, method: string, body: unknown, pick: (b: Record<string, unknown>) => T | undefined): Promise<Answer<T>> {
  return answer(await hostFetch(path, { method, headers: JSON_HEADERS, body: JSON.stringify(body) }), pick, 'Could not save. Try again.');
}

export interface ProductFields { title: string; description: string; price: number; currency: string; downloadCap?: number }

/** Multipart: the file and the fields as JSON text. */
export async function createFileProduct(file: File, fields: ProductFields): Promise<Answer<ProductView>> {
  const form = new FormData();
  form.append('product', JSON.stringify(fields));
  form.append('file', file);
  return answer(await hostFetch('/api/money/products', { method: 'POST', body: form }), (b) => b.product as ProductView | undefined, 'The upload did not finish. Try again.');
}

export const createVideoProduct = (source: { type: string; id: string }, fields: ProductFields) =>
  hostSend('/api/money/products/video', 'POST', { ...fields, source }, (b) => b.product as ProductView | undefined);
export const updateProduct = (id: string, patch: Record<string, unknown>) => hostSend(`/api/money/products/${enc(id)}`, 'PATCH', patch, (b) => b.product as ProductView | undefined);
export const deleteProduct = (id: string) => hostSend(`/api/money/products/${enc(id)}`, 'DELETE', {}, (b) => (b.success ? true : undefined));
export const refundPurchase = (id: string) => hostSend(`/api/money/purchases/${enc(id)}/refund`, 'POST', {}, (b) => (b.success ? String(b.refund ?? '') : undefined));
