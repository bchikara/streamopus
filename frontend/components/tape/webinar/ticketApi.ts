import { apiUrl, hostFetch, type PaymentStatus } from './api';

/**
 * Paid tickets over REST (backend controllers/paymentsController.ts): the
 * creator's payout account, the buyer's return from Stripe Checkout, and the
 * host's refunds. Card details never pass through Cue: the buyer types them
 * on Stripe's own page.
 */

export interface PayoutStatus {
  setUp: boolean; connected: boolean; ready: boolean;
  status: 'none' | 'active' | 'pending' | 'restricted' | 'rejected' | 'unsupported' | 'unknown';
  requirementsDue: boolean; feePercent: number;
}

export async function loadPayouts(fresh = false): Promise<PayoutStatus> {
  const r = await hostFetch(`/api/payouts${fresh ? '?fresh=1' : ''}`);
  const b = (await r.json().catch(() => ({}))) as { payouts?: PayoutStatus; message?: string };
  if (!r.ok || !b.payouts) throw new Error(b.message ?? 'Could not load your payout account.');
  return b.payouts;
}

/** Stripe's hosted onboarding (new account, finishing it, or updating details). Returns the address or a plain message. */
export async function startOnboarding(country: string): Promise<{ url: string } | { message: string }> {
  const r = await hostFetch('/api/payouts/onboarding', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ country }) });
  const b = (await r.json().catch(() => ({}))) as { url?: string; message?: string };
  return r.ok && b.url ? { url: b.url } : { message: b.message ?? 'Could not reach Stripe. Try again.' };
}

const keyName = (publicId: string) => `cue-checkout-key:${publicId}`;

/** Kept in this tab only, so the page it comes back to (and no other browser) can show the watch link. */
export function rememberCheckoutKey(publicId: string, key: string): void {
  try { sessionStorage.setItem(keyName(publicId), key); } catch { /* storage off: the watch link still arrives by email */ }
}
export function checkoutKeyFor(publicId: string): string | null {
  try { return sessionStorage.getItem(keyName(publicId)); } catch { return null; }
}

/** The buyer is back from Checkout: is it paid yet? The watch link comes with "paid", only for this tab's key. */
export async function loadCheckoutState(publicId: string, checkoutId: string, key: string): Promise<{ status: PaymentStatus | 'unknown'; watchUrl?: string }> {
  const r = await fetch(apiUrl(`/api/webinars/public/${encodeURIComponent(publicId)}/checkout/${encodeURIComponent(checkoutId)}`), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }), cache: 'no-store',
  });
  if (r.status === 404) return { status: 'unknown' };
  if (!r.ok) throw new Error('Could not check the payment.');
  const b = (await r.json()) as { status: PaymentStatus; watchUrl?: string };
  return { status: b.status, watchUrl: b.watchUrl };
}

export async function refundOne(sessionId: string, registrantId: string): Promise<string | null> {
  const r = await hostFetch(`/api/webinars/session/${sessionId}/registrants/${registrantId}/refund`, { method: 'POST' });
  if (r.ok) return null;
  const b = (await r.json().catch(() => ({}))) as { message?: string };
  return b.message ?? 'Could not refund. Try again.';
}

export async function refundEveryone(sessionId: string): Promise<{ refunded: number; failed: number } | string> {
  const r = await hostFetch(`/api/webinars/session/${sessionId}/refunds`, { method: 'POST' });
  const b = (await r.json().catch(() => ({}))) as { refunded?: number; failed?: number; message?: string };
  return r.ok ? { refunded: b.refunded ?? 0, failed: b.failed ?? 0 } : b.message ?? 'Could not refund. Try again.';
}

/** "$20.00" from cents, in the visitor's own number style. */
export function money(cents: number, currency: string): string {
  try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency.toUpperCase() }).format(cents / 100); } catch { return `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`; }
}

export const PAYMENT_LABEL: Record<PaymentStatus, string> = {
  pending: 'Paying', paid: 'Paid', expired: 'Did not pay', failed: 'Payment failed', refunded: 'Refunded', disputed: 'Disputed',
};
