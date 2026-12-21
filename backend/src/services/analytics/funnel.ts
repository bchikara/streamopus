import mongoose from 'mongoose';
import { FunnelProgress, type FunnelField } from '../../models/FunnelProgress';
import { DAY_MS, buildFunnel, isDay7, isVia, milestonesOf, VIAS, type FunnelReport, type FunnelRow, type Props } from '../../utils/analytics/funnelRules';

/**
 * The trial funnel's store (docs/ANALYTICS.md "Trial funnel"). track()
 * (services/analytics/track.ts) calls noteFunnel for funnel events after the
 * same consent check as PostHog (real account, not opted out), whether or not
 * PostHog is set up, so the owner dashboard works from Cue's own database.
 * Each step is written once (a conditional $set on a missing field), so
 * retried jobs and repeated events change nothing.
 */

const oid = (id: string) => new mongoose.Types.ObjectId(id);

async function markOnce(userId: string, field: FunnelField, at: Date, extra: Record<string, unknown> = {}): Promise<void> {
  await FunnelProgress.updateOne({ userId: oid(userId), [field]: { $exists: false } }, { $set: { [field]: at, ...extra } });
}

/** Records the funnel steps this event reaches for the first time. Accounts made before the funnel existed have no row and are skipped. */
export async function noteFunnel(userId: string, event: string, props: Props, at = new Date()): Promise<void> {
  if (event === 'signed_up') {
    const social = props.method !== 'email';
    await FunnelProgress.updateOne({ userId: oid(userId) }, {
      $setOnInsert: { signedUpAt: at, method: String(props.method ?? 'email'), via: isVia(props.via) ? props.via : 'direct', ...(social ? { verifiedAt: at } : {}) },
    }, { upsert: true });
    return;
  }
  const row = await FunnelProgress.findOne({ userId: oid(userId) }).select('signedUpAt').lean<{ signedUpAt: Date } | null>();
  if (!row) return;
  const { fields, paidPlan } = milestonesOf(event, props);
  for (const f of fields) await markOnce(userId, f, at, f === 'paidAt' && paidPlan ? { paidPlan } : {});
  if (isDay7(row.signedUpAt, at)) await markOnce(userId, 'day7At', at);
}

/** Forgets an account's funnel row (opt-out, account deletion). */
export const forgetFunnelOf = (userId: mongoose.Types.ObjectId | string) => FunnelProgress.deleteOne({ userId: typeof userId === 'string' ? oid(userId) : userId });

export interface FunnelQuery { weeks: number; via: string | null }

/** `?weeks=` 1..52 (default 12), `?via=` one of the sign-up sources or none. */
export function readFunnelQuery(q: Record<string, unknown>): FunnelQuery {
  const w = Number(q.weeks);
  return { weeks: Number.isInteger(w) && w >= 1 && w <= 52 ? w : 12, via: isVia(q.via) ? q.via : null };
}

export interface FunnelAnswer extends FunnelReport { weeks: number; via: string | null; sources: Record<string, number> }

/** The owner dashboard: accounts that signed up in the last `weeks` weeks, filtered by source. */
export async function loadFunnel(q: FunnelQuery, now = new Date()): Promise<FunnelAnswer> {
  const since = new Date(now.getTime() - q.weeks * 7 * DAY_MS);
  const rows = await FunnelProgress.find({ signedUpAt: { $gte: since } }).select('-_id -userId -method -__v').lean<FunnelRow[]>();
  const sources = Object.fromEntries(VIAS.map((v) => [v, rows.filter((r) => r.via === v).length]));
  const picked = q.via ? rows.filter((r) => r.via === q.via) : rows;
  return { ...buildFunnel(picked, now), weeks: q.weeks, via: q.via, sources };
}
