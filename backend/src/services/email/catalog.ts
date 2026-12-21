import { NOTIFICATION_KINDS, type NotificationKind } from '../../models/Notification';

/**
 * Every kind of email Cue sends, with the rules that set its headers
 * (docs/EMAILS.md is the human-readable copy of this list).
 *
 * required: the person cannot turn it off (account security, something they
 *   just asked for, a direct invite from a person). No List-Unsubscribe.
 * optional: has a one-click unsubscribe (List-Unsubscribe + -Post) mapped to
 *   `unsubscribe`: the person's notification settings, the registrant's
 *   "stop emails about this event", an invitee's reminders for a booking, or
 *   meeting follow-ups and reminders for that address (EmailSuppression kinds),
 *   or one lifecycle topic of an account (tips, digest, usage alerts).
 * automated: Auto-Submitted: auto-generated (no out-of-office loops). A
 *   reply the support team wrote by hand is not automated.
 * replyTo: who a reply reaches when it is not the From address.
 */

export type UnsubscribeTarget = 'none' | 'notification' | 'registrant' | 'invitee' | 'meeting' | 'lifecycle' | 'batch' | 'reviewer';
export type ReplyTarget = 'support' | 'sender';
export type EmailGroup = 'account' | 'sessions' | 'team' | 'notifications' | 'webinar' | 'support' | 'meetings' | 'lifecycle' | 'members';

export interface EmailKindInfo {
  group: EmailGroup;
  label: string;
  required: boolean;
  unsubscribe: UnsubscribeTarget;
  automated: boolean;
  replyTo?: ReplyTarget;
}

const account = (label: string): EmailKindInfo => ({ group: 'account', label, required: true, unsubscribe: 'none', automated: true });
const lifecycle = (label: string): EmailKindInfo => ({ group: 'lifecycle', label, required: false, unsubscribe: 'lifecycle', automated: true });

/** Honest billing and lifecycle email (services/billing/renewalReminders.ts, services/lifecycle/). Kept in one block so other work can add kinds beside it. */
const LIFECYCLE_AND_BILLING = {
  billing_cancel_scheduled: account('Cancelled at the end of the period: end date, content kept, reactivate'),
  billing_reactivated: account('A scheduled cancel was undone'),
  billing_renewal_reminder: account('Renewal coming up (7 days before yearly, 3 before monthly): amount, date, manage or cancel'),
  billing_trial_ending: account('Free trial ends in 3 days'),
  trial_started: account('Your 14-day trial started: what is included and its limits'),
  trial_three_days: account('Trial: 3 days left'),
  trial_ends_tomorrow: account('Trial ends tomorrow'),
  trial_ended: account('Trial ended: the account is read-only (watch and download), choose a plan'),
  readonly_cleanup_warning: account('Read-only account: files move to the Trash in 7 days (only with READONLY_CLEANUP)'),
  lifecycle_welcome: lifecycle('Welcome (new account)'),
  lifecycle_first_show: lifecycle('Record your first show (a day in, nothing recorded)'),
  lifecycle_first_clips: lifecycle('Your first clips are ready'),
  lifecycle_invite_guest: lifecycle('Bring a guest (recorded, never invited anyone)'),
  lifecycle_usage_near: lifecycle('80% of a plan limit this month'),
  lifecycle_usage_reached: lifecycle('A plan limit reached this month'),
  lifecycle_digest: lifecycle('Weekly digest: clips, posts, results (skipped when empty)'),
  lifecycle_winback: { ...lifecycle('30 days without opening Cue (once)'), replyTo: 'support' },
} as const satisfies Record<string, EmailKindInfo>;

const member = (label: string): EmailKindInfo => ({ group: 'members', label, required: true, unsubscribe: 'none', automated: true });

/** A creator's fan members (services/money/): about a membership they pay for, so required, like Cue's own billing emails. */
const MEMBERS = {
  member_welcome: member('Joined a creator\'s membership: the member page link'),
  member_renewal_reminder: member('Membership renews in 3 days: amount, date, cancel in one click'),
  member_cancel_scheduled: member('Membership cancelled: access until the period end, no more charges, keep it'),
  member_ended: member('Membership ended: no more charges'),
  member_link: member('"Email me my member link" (asked for on a members-only page)'),
  purchase_access: member('Bought a creator\'s product or pay-per-view: the buyer\'s own link'),
  purchase_links: member('"Email me my links" (asked for on a product page)'),
  purchase_refunded: member('A purchase was refunded: access ended'),
} as const satisfies Record<string, EmailKindInfo>;

const booking = (label: string): EmailKindInfo => ({ group: 'sessions', label, required: true, unsubscribe: 'none', automated: true });

/** Guest booking pages (services/guestBooking/): about a booking the guest made or a guest on the host's own page, so required. */
const BOOKINGS = {
  booking_confirmed: booking('Guest booked a time on a booking page: time, studio link, reschedule/cancel link, calendar invite (to the guest)'),
  booking_host_new: booking('A guest booked your show: who, when, their topics, calendar invite (to the host)'),
  booking_moved: booking('A booking moved to a new time, with the updated calendar invite (guest and host)'),
  booking_cancelled: booking('A booking was cancelled, with the calendar cancel (guest and host)'),
  booking_reminder: booking('Booking reminder, a day and an hour before (guest and host)'),
} as const satisfies Record<string, EmailKindInfo>;

const BASE = {
  ...MEMBERS,
  ...BOOKINGS,
  verify_email: account('Verify your email (sign-up, resend)'),
  password_reset: account('Reset your password'),
  password_changed: account('Your password was changed'),
  account_exists: account('Sign-up with an address that already has an account'),
  sign_in_method_added: account('Google or GitHub sign-in linked'),
  billing_started: account('Paid plan started (or trial started)'),
  billing_changed: account('Plan changed'),
  billing_payment_failed: account('Payment failed, with the end of the grace period'),
  billing_recovered: account('Payment received after a failure'),
  billing_canceled: account('Subscription ended: the account is read-only'),
  billing_downgraded: account('Read-only after the grace period of a failed payment'),
  content_export_ready: account('Your content download is ready (Download all my content)'),
  sign_in_method_removed: account('Google or GitHub sign-in unlinked in Settings'),
  password_added: account('A password added to an account that signed in with Google or GitHub'),
  email_change_confirm: account('Confirm a new email address'),
  email_change_requested: account('Email change requested (to the old address)'),
  email_change_taken: account('Email change to an address that has an account'),
  email_changed: { ...account('Your email was changed (to the old address)'), replyTo: 'support' },
  new_sign_in: { ...account('Sign-in from a new device or country'), replyTo: 'support' },
  two_step_changed: { ...account('Two-step sign-in turned on or off, a recovery code used, new codes, or reset by staff'), replyTo: 'support' },
  session_invite: { group: 'sessions', label: 'Invite to a session (guest or producer)', required: true, unsubscribe: 'none', automated: true },
  session_update: { group: 'sessions', label: 'A booked session moved', required: true, unsubscribe: 'none', automated: true },
  session_reminder: { group: 'sessions', label: 'Session reminder (a day and an hour before)', required: false, unsubscribe: 'invitee', automated: true },
  session_cancelled: { group: 'sessions', label: 'Session cancelled or you were taken off it', required: true, unsubscribe: 'none', automated: true },
  workspace_invite: { group: 'team', label: 'Invite to a workspace', required: true, unsubscribe: 'none', automated: true },
  collab_digest: { group: 'notifications', label: 'Batched comment and approval updates not yet read in Cue (every 15 minutes, hourly or daily, per person)', required: false, unsubscribe: 'batch', automated: true },
  review_reply: { group: 'notifications', label: 'A reply to a comment a review-link reviewer (no account) wrote, when they asked for it', required: false, unsubscribe: 'reviewer', automated: true },
  review_reply_confirm: { group: 'notifications', label: 'Confirm an address a review-link reviewer gave for reply emails (double opt-in; carries nothing about the work)', required: true, unsubscribe: 'none', automated: true },
  show_guest_invite: { group: 'team', label: 'A show was shared with an address that has no Cue account yet', required: true, unsubscribe: 'none', automated: true },
  webinar_confirm: { group: 'webinar', label: 'Registration confirmed', required: true, unsubscribe: 'registrant', automated: true },
  webinar_ticket_resume: { group: 'webinar', label: 'Finish paying (paid registration still open)', required: true, unsubscribe: 'registrant', automated: true },
  webinar_reminder: { group: 'webinar', label: 'Event reminder', required: false, unsubscribe: 'registrant', automated: true },
  webinar_live: { group: 'webinar', label: "We're live", required: false, unsubscribe: 'registrant', automated: true },
  webinar_replay: { group: 'webinar', label: 'Replay is ready', required: false, unsubscribe: 'registrant', automated: true },
  webinar_certificate: { group: 'webinar', label: 'Attendance certificate (PDF attached)', required: false, unsubscribe: 'registrant', automated: true },
  support_team: { group: 'support', label: 'Support message (to the Cue team)', required: true, unsubscribe: 'none', automated: true, replyTo: 'sender' },
  support_reply: { group: 'support', label: 'Support replied (to the person)', required: true, unsubscribe: 'none', automated: false, replyTo: 'support' },
  meeting_followup: { group: 'meetings', label: "Meeting follow-up the host wrote and sent", required: false, unsubscribe: 'meeting', automated: false, replyTo: 'sender' },
  meeting_reminder: { group: 'meetings', label: 'Action item due today (reminder the host turned on)', required: false, unsubscribe: 'meeting', automated: true, replyTo: 'sender' },
  contact_form: { group: 'support', label: 'Contact form message (to the Cue team)', required: true, unsubscribe: 'none', automated: true, replyTo: 'sender' },
  content_taken_down: { ...account('Staff took down an item after a report or copyright notice, with how to appeal'), replyTo: 'support' },
  content_restored: { ...account('A taken-down item is back'), replyTo: 'support' },
  account_warning: { ...account('Staff warning about reported content (nothing removed)'), replyTo: 'support' },
  account_suspended: { ...account('Account paused by staff, with how to appeal'), replyTo: 'support' },
  account_unsuspended: { ...account('Account active again'), replyTo: 'support' },
  dmca_counter_notice: { group: 'support', label: 'Counter-notice forwarded to the copyright complainant', required: true, unsubscribe: 'none', automated: true, replyTo: 'support' },
  ...LIFECYCLE_AND_BILLING,
} as const satisfies Record<string, EmailKindInfo>;

export type NotifyEmailKind = `notify_${NotificationKind}`;
export type EmailKind = keyof typeof BASE | NotifyEmailKind;

const NOTIFY_LABEL: Record<NotificationKind, string> = {
  export_ready: 'Export finished', export_failed: 'Export failed', take_ready: 'Added file ready to edit',
  upload_failed: 'Added file could not be prepared', transcript_ready: 'Transcript ready', clips_ready: 'Clip ideas found',
  guest_joined: 'Someone joined by your link', comment_mention: 'Mentioned in a review comment', comment_reply: 'Reply to your review comment',
  comment_new: 'New review comment on your work', approval_request: 'Asked to approve', approval_decision: 'Decision on your approval request',
  upload_unfinished: "Someone's take upload did not finish",
  engage_flagged: 'A comment on your post was flagged',
  webhook_disabled: 'A webhook endpoint was turned off after failing (to workspace owners)',
  post_failed: 'A scheduled or autopilot post did not go out',
  account_reconnect: 'Cue can no longer post to a connected account (reconnect it)',
  account_expiring: 'A connected account needs reconnecting soon',
  show_recap: 'A producer ended your show: its recap',
  voice_consent: 'Someone asks to make an AI copy of your voice (your consent link)',
  crm_sync_failed: 'Webinar registrants did not reach your CRM',
  domain_check: 'A verified domain\'s DNS records went missing, or Cue unverified it (to workspace owners and admins)',
  approval_due: 'An approval you were asked for is due tomorrow, or overdue',
  access_request: 'Someone asks to see one of your shows (to workspace owners and admins)',
  access_decision: 'Your request to see a show was answered',
  show_shared: 'A show was shared with you as a guest',
  review_link_locked: 'Password entry on one of your review links was paused after many wrong tries',
};

export const notifyKind = (k: NotificationKind): NotifyEmailKind => `notify_${k}`;

const NOTIFY = Object.fromEntries(NOTIFICATION_KINDS.map((k) => [notifyKind(k), {
  group: 'notifications', label: NOTIFY_LABEL[k], required: false, unsubscribe: 'notification', automated: true,
} satisfies EmailKindInfo])) as Record<NotifyEmailKind, EmailKindInfo>;

export const EMAIL_KINDS: Record<EmailKind, EmailKindInfo> = { ...BASE, ...NOTIFY };

export const ALL_EMAIL_KINDS = Object.keys(EMAIL_KINDS) as EmailKind[];

export const isEmailKind = (v: unknown): v is EmailKind => typeof v === 'string' && Object.prototype.hasOwnProperty.call(EMAIL_KINDS, v);

/** The notification kind behind a notify_* email kind, or null. */
export function notificationOf(kind: EmailKind): NotificationKind | null {
  if (!kind.startsWith('notify_')) return null;
  const k = kind.slice('notify_'.length);
  return (NOTIFICATION_KINDS as readonly string[]).includes(k) ? (k as NotificationKind) : null;
}

/** The kinds a meeting unsubscribe link stops for that address. */
export const MEETING_EMAIL_KINDS: readonly EmailKind[] = ['meeting_followup', 'meeting_reminder'];
