import type { WhiteLabelLook } from '@/lib/whiteLabel/look';
import { apiUrl, hostFetch } from '@/components/tape/webinar/api';
import { failureOfResponse } from '@/lib/net/loadError';

/**
 * Tips and memberships over REST (backend routes/moneyRoutes.ts). Public
 * calls send no sign-in; the creator's calls go through hostFetch. Amounts
 * are cents; the server checks every amount against the creator's settings
 * and tier prices, so nothing here decides what is charged.
 */

export interface PublicTier { id: string; name: string; price: number; currency: string; priceText: string; perks: string }
export interface CreatorPage {
  publicId: string; name: string; open: boolean;
  tips: { on: boolean; currency: string; presets: number[] };
  members: { on: boolean; tiers: PublicTier[] };
  /** White label of the page's workspace (backend services/customDomains/creatorHost.ts); null = Cue's look. */
  whiteLabel?: WhiteLabelLook | null;
}

export interface TipSettings { enabled: boolean; currency: string; presets: number[]; alerts: boolean }
export interface MoneySettings {
  publicId: string; pageUrl: string; setUp: boolean; ready: boolean; tipFeePercent: number; memberFeePercent: number;
  tips: TipSettings; members: { enabled: boolean };
}
export type TipStatus = 'pending' | 'paid' | 'expired' | 'failed' | 'refunded' | 'disputed';
export interface TipRow { id: string; at: number; name: string; message: string; amount: number; fee: number; currency: string; status: TipStatus; source: string; refundable: boolean }
export interface Totals { count: number; gross: number; fees: number; net: number }
export interface TipsList { tips: TipRow[]; totals: Record<string, { all: Totals; month: Totals }> }
export interface TierView { id: string; name: string; price: number; currency: string; priceText: string; perks: string; archived: boolean; members: number }
export interface MemberRow { id: string; name: string; email: string; tier: string; status: string; since: number | null; renews: number | null; ending: boolean }
export interface MemberShow { publicId: string; title: string; start: number; replay: boolean }
export interface MemberView {
  creator: string; creatorPage: string; tier: string; price: string; status: string; access: boolean;
  renews: number | null; ending: boolean; canCancel: boolean; canPortal: boolean; shows: MemberShow[];
}

export type Answer<T> = { ok: true; value: T } | { ok: false; message: string };

const JSON_HEADERS = { 'Content-Type': 'application/json' };

async function answer<T>(r: Response, pick: (b: Record<string, unknown>) => T | undefined, fallback: string): Promise<Answer<T>> {
  const b = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  const v = r.ok ? pick(b) : undefined;
  if (v !== undefined) return { ok: true, value: v };
  const msg = typeof b.message === 'string' ? b.message : r.status === 429 ? 'Too many tries. Wait a little and try again.' : fallback;
  return { ok: false, message: msg };
}

const post = (path: string, body: unknown = {}) => fetch(apiUrl(path), { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });

export function money(cents: number, currency: string): string {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100); } catch { return `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`; }
}

export async function loadCreatorPage(publicId: string): Promise<CreatorPage> {
  const r = await fetch(apiUrl(`/api/money/public/${encodeURIComponent(publicId)}`), { cache: 'no-store' });
  if (!r.ok) throw failureOfResponse(r);
  return ((await r.json()) as { page: CreatorPage }).page;
}

export interface TipRequest { amount: number; name: string; message: string; source?: { watch?: string; kind?: 'embed' } }

export async function startTip(publicId: string, body: TipRequest): Promise<Answer<string>> {
  return answer(await post(`/api/money/public/${encodeURIComponent(publicId)}/tips`, body), (b) => (typeof b.url === 'string' ? b.url : undefined), 'The tip did not start. Try again.');
}

export async function startJoin(publicId: string, body: { tierId: string; email: string; name: string }): Promise<Answer<{ url: string; key: string }>> {
  return answer(await post(`/api/money/public/${encodeURIComponent(publicId)}/members`, body),
    (b) => (typeof b.url === 'string' && typeof b.key === 'string' ? { url: b.url, key: b.key } : undefined), 'Joining did not start. Try again.');
}

export async function askMemberLink(where: { creator?: string; webinar?: string }, email: string): Promise<Answer<string>> {
  return answer(await post('/api/money/public/link', { ...where, email }), (b) => (typeof b.message === 'string' ? b.message : undefined), 'That did not go through. Try again.');
}

const KEY_NAME = (publicId: string) => `cue-member-key:${publicId}`;
/** The joining browser keeps the member key so the welcome page can open the member page (the email has it too). */
export function rememberMemberKey(publicId: string, key: string): void {
  try { localStorage.setItem(KEY_NAME(publicId), key); } catch { /* storage off: the email still has the link */ }
}
export function memberKeyFor(publicId: string): string | null {
  try { return localStorage.getItem(KEY_NAME(publicId)); } catch { return null; }
}

export async function loadMember(key: string): Promise<MemberView> {
  const r = await fetch(apiUrl(`/api/money/member/${encodeURIComponent(key)}`), { cache: 'no-store' });
  if (!r.ok) throw failureOfResponse(r);
  return ((await r.json()) as { member: MemberView }).member;
}

export async function memberAction(key: string, action: 'cancel' | 'keep'): Promise<Answer<MemberView>> {
  return answer(await post(`/api/money/member/${encodeURIComponent(key)}/${action}`), (b) => b.member as MemberView | undefined, 'That did not go through. Try again.');
}

export async function memberPortal(key: string): Promise<Answer<string>> {
  return answer(await post(`/api/money/member/${encodeURIComponent(key)}/portal`), (b) => (typeof b.url === 'string' ? b.url : undefined), 'Stripe did not open. Try again.');
}

export async function memberWatch(key: string, publicId: string): Promise<Answer<string>> {
  return answer(await post(`/api/money/member/${encodeURIComponent(key)}/watch/${encodeURIComponent(publicId)}`), (b) => (typeof b.watchUrl === 'string' ? b.watchUrl : undefined), 'That show did not open. Try again.');
}

async function hostJson<T>(path: string, pick: (b: Record<string, unknown>) => T): Promise<T> {
  const r = await hostFetch(path, { cache: 'no-store' });
  if (!r.ok) throw failureOfResponse(r);
  return pick((await r.json()) as Record<string, unknown>);
}

export const loadMoneySettings = () => hostJson('/api/money/settings', (b) => b.settings as MoneySettings);
export const loadTips = () => hostJson('/api/money/tips', (b) => ({ tips: b.tips, totals: b.totals }) as TipsList);
export const loadTiers = () => hostJson('/api/money/tiers', (b) => b.tiers as TierView[]);
export const loadMembers = () => hostJson('/api/money/members', (b) => ({ members: b.members as MemberRow[], active: Number(b.active ?? 0) }));

async function hostSend<T>(path: string, method: string, body: unknown, pick: (b: Record<string, unknown>) => T | undefined): Promise<Answer<T>> {
  return answer(await hostFetch(path, { method, headers: JSON_HEADERS, body: JSON.stringify(body) }), pick, 'Could not save. Try again.');
}

export const saveMoneySettings = (patch: Partial<{ tips: Partial<TipSettings>; members: { enabled: boolean } }>) =>
  hostSend('/api/money/settings', 'PATCH', patch, (b) => b.settings as MoneySettings | undefined);
export const refundTip = (id: string) => hostSend(`/api/money/tips/${encodeURIComponent(id)}/refund`, 'POST', {}, (b) => (b.success ? String(b.refund ?? '') : undefined));
export const createTier = (t: { name: string; price: number; currency: string; perks: string }) => hostSend('/api/money/tiers', 'POST', t, (b) => b.tier as TierView | undefined);
export const updateTier = (id: string, patch: Record<string, unknown>) => hostSend(`/api/money/tiers/${encodeURIComponent(id)}`, 'PATCH', patch, (b) => b.tier as TierView | undefined);
