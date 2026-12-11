import { env } from './env';
import { bool, num } from './envReaders';

/**
 * Settings for creator money: tips and fan memberships (services/money/),
 * read with the same readers as config/env.ts. Kept in their own module
 * because env.ts is at its size limit (the envGroups split lives on another
 * branch; move these into an envGroups/money.ts when it lands). The owner's
 * list lives in docs/OWNER_ACTIONS.md ("Creator money").
 *
 * - TIP_FEE_PERCENT: Cue's share of each tip, 0-50, default 5. OWNER DECISION
 *   (OWNER_ACTIONS 3.25): the number is a placeholder until the owner sets it.
 * - MEMBER_FEE_PERCENT: Cue's share of each membership payment, 0-50,
 *   default 5. OWNER DECISION (same item).
 * - PAYMENTS_STUB: TEST ONLY. Selling is "set up" with stub keys and every
 *   Stripe Connect call (tickets, tips, memberships, payout onboarding) is
 *   answered by the in-process fake (services/payments/stub/fakeConnect.ts).
 *   Never honoured in production, like BILLING_STUB.
 *
 * Tax: the creator is the seller of record on their own Stripe account
 * (direct charges), so Cue turns on no automatic tax for tips or memberships.
 * Whether to offer Stripe Tax on creators' accounts is an OWNER DECISION
 * (OWNER_ACTIONS 3.25, OPEN_QUESTIONS 15).
 */

export interface MoneyEnv {
  TIP_FEE_PERCENT: number;
  MEMBER_FEE_PERCENT: number;
  PAYMENTS_STUB: boolean;
}

const IS_PROD = env.NODE_ENV === 'production';
const percent = (key: string): number => Math.min(50, Math.max(0, num(key, 5)));

export const moneyEnv: MoneyEnv = {
  TIP_FEE_PERCENT: percent('TIP_FEE_PERCENT'),
  MEMBER_FEE_PERCENT: percent('MEMBER_FEE_PERCENT'),
  PAYMENTS_STUB: !IS_PROD && bool('PAYMENTS_STUB', false),
};
