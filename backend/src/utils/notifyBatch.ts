import type { NotificationKind } from '../models/Notification';

/**
 * Batched collaboration email, the rules only (services/notifyDigest.ts
 * applies them). Patterns: Figma batches comment email (about 30 minutes),
 * Linear sends an @mention at once and the rest as a digest, Notion and
 * Frame.io skip what you already read in the app.
 * - An @mention emails at once (never batched).
 * - Comments, replies, approvals, due reminders, access requests and shares
 *   wait in the inbox and go as one email per person, on that person's
 *   setting: every 15 minutes (default), hourly, daily, or each one at once;
 *   'off' sends none of them by email (the inbox still has them).
 * - A batch is due once its oldest waiting line is a full window old.
 * - Lines already read in the app are left out; nothing left = no email.
 * - Nobody is told about their own action (callers skip the actor; notify
 *   also refuses `actorId === userId`).
 */

export const BATCH_SETTINGS = ['immediate', '15m', 'hourly', 'daily', 'off'] as const;
export type BatchSetting = (typeof BATCH_SETTINGS)[number];
export const DEFAULT_BATCH: BatchSetting = '15m';

export const isBatchSetting = (v: unknown): v is BatchSetting => typeof v === 'string' && (BATCH_SETTINGS as readonly string[]).includes(v);

/** Kinds that may wait for the batch (never comment_mention). */
export const BATCHED_KINDS: ReadonlyArray<NotificationKind> = [
  'comment_new', 'comment_reply', 'approval_request', 'approval_decision', 'approval_due', 'access_request', 'access_decision', 'show_shared',
];

export const WINDOW_MS: Record<Exclude<BatchSetting, 'immediate' | 'off'>, number> = { '15m': 15 * 60_000, hourly: 3600_000, daily: 86_400_000 };

export const settingOf = (v: unknown): BatchSetting => (isBatchSetting(v) ? v : DEFAULT_BATCH);

/** What happens to an email of this kind for a person with this setting. */
export function emailRoute(kind: NotificationKind, setting: BatchSetting): 'now' | 'batch' | 'none' {
  if (!BATCHED_KINDS.includes(kind) || setting === 'immediate') return 'now';
  return setting === 'off' ? 'none' : 'batch';
}

/** Is a person's batch due, given the oldest waiting line? */
export function batchDue(setting: BatchSetting, oldestAt: number, now: number): boolean {
  if (setting === 'immediate' || setting === 'off') return true;
  return now - oldestAt >= WINDOW_MS[setting];
}
