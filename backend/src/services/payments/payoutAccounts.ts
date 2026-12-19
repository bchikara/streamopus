import mongoose from 'mongoose';
import { env } from '../../config/env';
import { paymentsConfig, SELLING_NOT_SET_UP, STUB_CONNECT_KEY } from '../../config/payments';
import PayoutAccount, { type IPayoutAccount } from '../../models/PayoutAccount';
import User from '../../models/User';
import type { FetchLike } from '../billing/stripeApi';
import { createConnectedAccount, createOnboardingLink, retrieveAccountStatus, type ConnectClient } from './stripeConnect';
import { viewingAs } from '../../startup/readOnlyGuard';

/**
 * A creator's payout account: create it on Stripe (once), send them to
 * Stripe's hosted onboarding, read back whether it can take card payments.
 * Cue never sees identity, bank or tax details.
 */

let fetchImpl: FetchLike = (url, init) => fetch(url, init);
/** Checks put a fake Stripe here; nothing in a check ever reaches api.stripe.com. */
export function setStripeFetchForChecks(f: FetchLike): void { fetchImpl = f; }

export class NotSetUpError extends Error {
  constructor() { super(SELLING_NOT_SET_UP); this.name = 'NotSetUpError'; }
}

/** The Stripe client for Connect calls, or NotSetUpError when selling is off on this server. */
export async function connectClient(): Promise<ConnectClient> {
  const cfg = await paymentsConfig();
  if (!cfg.configured) throw new NotSetUpError();
  // The stub key (PAYMENTS_STUB, never in production) is answered in process, never sent to Stripe.
  if (cfg.secretKey === STUB_CONNECT_KEY) {
    const { fakeConnectFetch } = await import('./stub/fakeConnect');
    return { secretKey: cfg.secretKey, fetch: fakeConnectFetch, apiVersion: cfg.apiVersion };
  }
  return { secretKey: cfg.secretKey, fetch: fetchImpl, apiVersion: cfg.apiVersion };
}

const frontend = (): string => env.FRONTEND_URL.split(',')[0].trim().replace(/\/$/, '');
export const payoutsPage = (extra = ''): string => `${frontend()}/dashboard/settings?s=payouts${extra}`;

/** Re-read from Stripe at most this often when a page or a sale asks. */
const FRESH_MS = 60_000;

export interface PayoutView {
  setUp: boolean;
  connected: boolean;
  /** Can sell now (card payments active). */
  ready: boolean;
  status: IPayoutAccount['cardPayments'] | 'none';
  requirementsDue: boolean;
  feePercent: number;
}

async function refresh(row: IPayoutAccount, force: boolean): Promise<IPayoutAccount> {
  if (!force && Date.now() - row.checkedAt.getTime() < FRESH_MS) return row;
  const s = await retrieveAccountStatus(await connectClient(), row.stripeAccountId);
  const next = await PayoutAccount.findOneAndUpdate({ _id: row._id }, { $set: { cardPayments: s.cardPayments, requirementsDue: s.requirementsDue, checkedAt: new Date() } }, { new: true });
  return next ?? row;
}

export async function payoutView(userId: string, force = false): Promise<PayoutView> {
  const cfg = await paymentsConfig();
  const base = { setUp: cfg.configured, feePercent: cfg.feePercent };
  const row = await PayoutAccount.findOne({ userId: new mongoose.Types.ObjectId(userId) });
  if (!row) return { ...base, connected: false, ready: false, status: 'none', requirementsDue: false };
  // Staff viewing as the person see the stored status: a re-read calls Stripe and writes the row.
  const fresh = cfg.configured && !viewingAs() ? await refresh(row, force) : row;
  return { ...base, connected: true, ready: cfg.configured && fresh.cardPayments === 'active', status: fresh.cardPayments, requirementsDue: fresh.requirementsDue };
}

const COUNTRY = /^[A-Za-z]{2}$/;

/** Creates the connected account once per Cue account (unique index + idempotency key), then a fresh onboarding link. */
export async function onboardingLink(userId: string, country: unknown): Promise<string> {
  const client = await connectClient();
  const uid = new mongoose.Types.ObjectId(userId);
  let row = await PayoutAccount.findOne({ userId: uid });
  if (!row) {
    const user = await User.findById(uid).select('email name').lean<{ email?: string; name?: string }>();
    if (!user?.email) throw new Error('Account has no email');
    const id = await createConnectedAccount(client, { email: user.email, name: user.name || user.email, country: typeof country === 'string' && COUNTRY.test(country) ? country : undefined }, `cue-acct-${userId}`);
    try {
      row = await PayoutAccount.create({ userId: uid, stripeAccountId: id, cardPayments: 'unknown', requirementsDue: true, checkedAt: new Date(0) });
    } catch (e) {
      if ((e as { code?: number }).code !== 11000) throw e;
      row = await PayoutAccount.findOne({ userId: uid });
      if (!row) throw e;
    }
  }
  return createOnboardingLink(client, row.stripeAccountId, payoutsPage('&stripe=back'), payoutsPage('&stripe=again'));
}

/** The account that sells this host's tickets, when it can take card payments now; else null. */
export async function sellingAccount(userId: mongoose.Types.ObjectId | string): Promise<string | null> {
  const cfg = await paymentsConfig();
  if (!cfg.configured) return null;
  const row = await PayoutAccount.findOne({ userId });
  if (!row) return null;
  const fresh = row.cardPayments === 'active' ? row : await refresh(row, false);
  return fresh.cardPayments === 'active' ? fresh.stripeAccountId : null;
}

/** account.updated from Stripe: re-read that account's status (the event itself is only a nudge). */
export async function accountChanged(stripeAccountId: string): Promise<boolean> {
  const row = await PayoutAccount.findOne({ stripeAccountId });
  if (!row) return false;
  await refresh(row, true);
  return true;
}
