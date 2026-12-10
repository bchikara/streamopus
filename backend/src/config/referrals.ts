/**
 * Referral rewards (gap-growth-loops). OWNER DECIDES the reward
 * (docs/OWNER_ACTIONS.md "Owner decides reward"): until it is set here, Cue
 * counts invites, sign-ups and conversions but grants nothing. Change it here;
 * nothing else hard-codes it (like config/plans.ts).
 *
 * - `none`: nothing is granted (the default).
 * - `credit`: Stripe customer balance credit on the referrer's account, in
 *   US cents, applied to their next invoice (needs billing set up and a
 *   Stripe customer; it waits until they have one).
 * - `minutes`: extra AI minutes for the referrer, stored on their growth
 *   profile (`GrowthProfile.bonusMinutes`).
 *
 * A reward is granted only for a converted referral (the referred account's
 * first paid invoice) that is still standing `HOLD_DAYS` later: a refund in
 * that time refuses it, so the reward can never be farmed with a
 * subscribe-then-refund loop.
 */

export type ReferralReward =
  | { kind: 'none' }
  | { kind: 'credit'; cents: number }
  | { kind: 'minutes'; minutes: number };

export const REFERRAL_REWARD: ReferralReward = { kind: 'none' };

/** Days a conversion must stand (no refund) before its reward is granted. */
export const HOLD_DAYS = 30;

/** First touch: a referral cookie lasts this many days and is never replaced while it lasts. */
export const ATTRIBUTION_DAYS = 30;

/** Most rewards one referrer can be granted (abuse ceiling). */
export const MAX_REWARDS_PER_REFERRER = 50;
