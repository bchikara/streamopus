import mongoose from 'mongoose';
import { EmailSuppression, SUPPRESSION_REASONS, type SuppressionReason } from '../../models/EmailSuppression';
import { logger } from '../../utils/logger';

/**
 * The suppression list: addresses that bounced for good or complained, so
 * Cue stops mailing them (providers suspend senders who keep doing it).
 *
 * Rules (pure, `blocks`): a hard bounce or a manual entry stops everything;
 * a complaint stops optional mail but still lets account-security mail
 * through (a password reset the person asked for), as Postmark and SES
 * recommend for transactional streams.
 *
 * The webhook (POST /api/email/events) takes one normalised shape so any
 * provider fits behind a small adapter: { type, email, permanent?, detail? }.
 */

export interface SuppressionHit { reason: SuppressionReason; kinds?: string[] }
export type SuppressionLookup = (email: string) => Promise<SuppressionHit | null>;

export function blocks(hit: SuppressionHit | null, required: boolean, kind?: string): boolean {
  if (!hit) return false;
  if (hit.reason === 'complaint') return !required;
  if (hit.reason === 'unsubscribed') return !required && Boolean(kind && hit.kinds?.includes(kind));
  return true;
}

const norm = (v: string): string => v.trim().toLowerCase();

/** The stored entry for an address. With no database connection (a standalone check) nothing is suppressed. */
export const lookupSuppression: SuppressionLookup = async (email) => {
  if (mongoose.connection.readyState !== 1) return null;
  const row = await EmailSuppression.findOne({ email: norm(email) }).select('reason kinds').lean<{ reason: SuppressionReason; kinds?: string[] }>();
  return row ? { reason: row.reason, ...(row.kinds?.length ? { kinds: row.kinds } : {}) } : null;
};

export async function suppress(email: string, reason: SuppressionReason, source: string, detail?: string): Promise<void> {
  await EmailSuppression.updateOne(
    { email: norm(email) },
    { $set: { reason, source: source.slice(0, 60), ...(detail ? { detail: detail.slice(0, 300) } : {}) } },
    { upsert: true },
  );
  logger.info('Email address suppressed', { reason, source });
}

/**
 * Turns off some kinds of optional mail for an address (a one-click
 * unsubscribe with no account behind it). A stronger entry already there
 * (bounce, complaint, manual) stays as it is; the kinds are added to it.
 */
export async function suppressKinds(email: string, kinds: readonly string[], source: string): Promise<void> {
  await EmailSuppression.updateOne(
    { email: norm(email) },
    { $addToSet: { kinds: { $each: [...kinds] } }, $setOnInsert: { reason: 'unsubscribed', source: source.slice(0, 60) } },
    { upsert: true },
  );
  logger.info('Email kinds unsubscribed', { kinds: kinds.join(','), source });
}

export async function unsuppress(email: string): Promise<boolean> {
  const r = await EmailSuppression.deleteOne({ email: norm(email) });
  return r.deletedCount === 1;
}

export type ProviderEvent = { type: 'bounce' | 'complaint'; email: string; permanent?: boolean; detail?: string };

/** The webhook body, or null when it is not the normalised shape. */
export function parseProviderEvent(body: unknown): ProviderEvent | null {
  const b = (body ?? {}) as Record<string, unknown>;
  if (b.type !== 'bounce' && b.type !== 'complaint') return null;
  if (typeof b.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email) || b.email.length > 254) return null;
  return {
    type: b.type, email: b.email,
    ...(typeof b.permanent === 'boolean' ? { permanent: b.permanent } : {}),
    ...(typeof b.detail === 'string' ? { detail: b.detail.slice(0, 300) } : {}),
  };
}

/** What an event does: a complaint or a permanent bounce suppresses; a soft bounce is only logged. */
export function reasonFor(e: ProviderEvent): SuppressionReason | null {
  if (e.type === 'complaint') return 'complaint';
  return e.permanent === false ? null : 'hard_bounce';
}

export const isSuppressionReason = (v: unknown): v is SuppressionReason => typeof v === 'string' && (SUPPRESSION_REASONS as readonly string[]).includes(v);
