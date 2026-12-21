import { api } from '@/lib/api';
import { failureOf, getData } from '@/lib/net/loadError';

/** The inbox (backend services/notifications.ts): what happened while you were elsewhere. */

export type NotificationKind =
  | 'export_ready' | 'export_failed' | 'take_ready' | 'upload_failed' | 'transcript_ready' | 'clips_ready' | 'guest_joined'
  | 'comment_mention' | 'comment_reply' | 'comment_new' | 'approval_request' | 'approval_decision' | 'upload_unfinished'
  | 'engage_flagged' | 'webhook_disabled' | 'post_failed' | 'account_reconnect' | 'account_expiring' | 'show_recap' | 'voice_consent'
  | 'crm_sync_failed' | 'domain_check' | 'approval_due' | 'access_request' | 'access_decision' | 'show_shared' | 'review_link_locked';

export interface AppNotification {
  id: string; kind: NotificationKind; title: string; body?: string; link?: string; read: boolean; createdAt: string;
}

export interface NotificationPage { notifications: AppNotification[]; unread: number; next: string | null }

/** Kinds in the order the settings list them, with the words each row uses. */
export const KIND_LABELS: ReadonlyArray<{ kind: NotificationKind; label: string; hint: string }> = [
  { kind: 'export_ready', label: 'Export finished', hint: 'Your file is ready to download.' },
  { kind: 'export_failed', label: 'Export failed', hint: 'An export could not be finished.' },
  { kind: 'take_ready', label: 'Ready to edit', hint: 'A studio take or a file you added can be opened in the editor.' },
  { kind: 'upload_failed', label: 'File could not be prepared', hint: 'A file you added could not be read.' },
  { kind: 'upload_unfinished', label: 'Upload did not finish', hint: 'Someone\'s recording stopped arriving from their browser, or arrived with gaps.' },
  { kind: 'transcript_ready', label: 'Transcript ready', hint: 'The words of a recording are written out.' },
  { kind: 'clips_ready', label: 'Clip ideas found', hint: 'Moments worth sharing were found in a recording.' },
  { kind: 'guest_joined', label: 'Someone joined', hint: 'A guest or producer came in by your link.' },
  { kind: 'comment_mention', label: 'Mentioned in a comment', hint: 'Someone wrote @ and your name on a take or edit.' },
  { kind: 'comment_reply', label: 'Replies to comments', hint: 'Someone answered a review thread you are in.' },
  { kind: 'comment_new', label: 'New review comments', hint: 'A reviewer commented on your take or edit.' },
  { kind: 'approval_request', label: 'Asked to approve', hint: 'Someone wants your approval on an export or a take.' },
  { kind: 'approval_decision', label: 'Approval decisions', hint: 'Your request was approved, or changes were asked for.' },
  { kind: 'approval_due', label: 'Approval due', hint: 'An approval you were asked for is due tomorrow, or overdue.' },
  { kind: 'access_request', label: 'Access requests', hint: 'Someone asks to see one of your shows (owners and admins).' },
  { kind: 'access_decision', label: 'Access answers', hint: 'Your request to see a show was answered.' },
  { kind: 'show_shared', label: 'Shared with you', hint: 'Someone shared a show with you as a guest.' },
  { kind: 'engage_flagged', label: 'Flagged comments', hint: 'A comment on one of your published posts looks abusive.' },
  { kind: 'post_failed', label: 'Post did not go out', hint: 'A platform turned down a post, with its reason and how to fix it.' },
  { kind: 'account_reconnect', label: 'Account needs reconnecting', hint: 'Cue lost access to a publishing account. Its posts wait in the queue until you reconnect.' },
  { kind: 'account_expiring', label: 'Sign-in ending soon', hint: 'A publishing account\'s sign-in ends in a few days. Reconnect so scheduled posts keep going out.' },
  { kind: 'voice_consent', label: 'Voice consent requests', hint: 'Someone asks to make an AI copy of your voice. Only you can agree, signed in, by saying a sentence out loud.' },
  { kind: 'show_recap', label: 'Show recap', hint: 'A producer ended your show while you were away; the recap is ready.' },
  { kind: 'crm_sync_failed', label: 'CRM sync failed', hint: 'Webinar registrants did not reach HubSpot, Salesforce or Mailchimp, with the reason and a Retry.' },
  { kind: 'domain_check', label: 'Domain records missing', hint: 'A verified custom or single sign-on domain stopped proving itself in DNS (workspace owners and admins).' },
  { kind: 'review_link_locked', label: 'Review link password attempts', hint: 'Someone tried many wrong passwords on one of your review links, so password entry there was paused for an hour.' },
  { kind: 'webhook_disabled', label: 'Webhook turned off', hint: 'Cue stopped sending to an endpoint that failed for 3 days (workspace owners).' },
];

export const FAILURE_KINDS: ReadonlySet<NotificationKind> = new Set(['export_failed', 'upload_failed', 'upload_unfinished', 'webhook_disabled', 'post_failed', 'account_reconnect', 'crm_sync_failed', 'domain_check', 'review_link_locked']);

const isPage = (b: Record<string, unknown>): NotificationPage | undefined =>
  Array.isArray(b.notifications) && typeof b.unread === 'number'
    ? { notifications: b.notifications as AppNotification[], unread: b.unread, next: typeof b.next === 'string' ? b.next : null }
    : undefined;

export function loadNotifications(before?: string | null): Promise<NotificationPage> {
  return getData(`/api/notifications${before ? `?before=${encodeURIComponent(before)}` : ''}`, isPage);
}

/** Marks some or all read; answers the unread count after. */
export async function markNotificationsRead(target: { ids: string[] } | { all: true }): Promise<number> {
  const r = await api.post<unknown>('/api/notifications/read', target);
  if (r.success === false) throw failureOf(r);
  return Number((r as unknown as { unread?: number }).unread ?? 0);
}

/** Lifecycle email topics (backend services/lifecycle/lifecycleRules.ts), on until turned off. */
export type LifecycleTopic = 'tips' | 'digest' | 'usage';

export const LIFECYCLE_LABELS: ReadonlyArray<{ topic: LifecycleTopic; label: string; hint: string }> = [
  { topic: 'tips', label: 'Getting started tips', hint: 'A welcome, a nudge to record your first show, your first clips, inviting a guest, and one note if you have been away a month.' },
  { topic: 'digest', label: 'Weekly digest', hint: 'Clips made, posts published and their results. Never sent for an empty week.' },
  { topic: 'usage', label: 'Usage alerts', hint: 'When you reach 80% and 100% of a plan limit in a month.' },
];

/** How comment and approval emails come (backend utils/notifyBatch.ts); @mentions always at once. */
export type BatchSetting = 'immediate' | '15m' | 'hourly' | 'daily' | 'off';
export const BATCH_LABELS: ReadonlyArray<{ value: BatchSetting; label: string }> = [
  { value: '15m', label: 'Every 15 min' }, { value: 'hourly', label: 'Hourly' }, { value: 'daily', label: 'Daily' }, { value: 'immediate', label: 'Each at once' }, { value: 'off', label: 'Off' },
];

export interface NotificationSettings { email: NotificationKind[]; lifecycle: LifecycleTopic[]; batch: BatchSetting; emailAvailable: boolean }

const isSettings = (b: Record<string, unknown>): NotificationSettings | undefined =>
  Array.isArray(b.email)
    ? { email: b.email as NotificationKind[], lifecycle: Array.isArray(b.lifecycle) ? (b.lifecycle as LifecycleTopic[]) : [], batch: BATCH_LABELS.some((x) => x.value === b.batch) ? b.batch as BatchSetting : '15m', emailAvailable: b.emailAvailable === true }
    : undefined;

export function loadNotificationSettings(): Promise<NotificationSettings> {
  return getData('/api/notifications/settings', isSettings);
}

export async function saveEmailKinds(email: NotificationKind[]): Promise<NotificationSettings> {
  return saveSettings({ email });
}

export async function saveLifecycleTopics(lifecycle: LifecycleTopic[]): Promise<NotificationSettings> {
  return saveSettings({ lifecycle });
}

export async function saveBatch(batch: BatchSetting): Promise<NotificationSettings> {
  return saveSettings({ batch });
}

async function saveSettings(body: { email?: NotificationKind[]; lifecycle?: LifecycleTopic[]; batch?: BatchSetting }): Promise<NotificationSettings> {
  const r = await api.put<unknown>('/api/notifications/settings', body);
  if (r.success === false) throw failureOf(r);
  const s = isSettings(r as unknown as Record<string, unknown>);
  if (!s) throw failureOf({ success: false, status: 500 });
  return s;
}
