import mongoose, { Document, Schema } from 'mongoose';

/**
 * One line in a person's inbox (services/notify.ts writes them): an export
 * finished or failed, an added file is ready to edit or could not be read,
 * a transcript or clip ideas are done, a guest came in by link, someone
 * @mentioned you, answered your review comment, commented on your work, asked
 * you to approve something or decided on your request, or someone's take
 * upload did not finish (services/uploadNotice.ts), or a comment on a
 * published post was flagged as abusive (services/engage/flag.ts), or Cue turned a
 * failing webhook endpoint off (services/webhooks/disabledNotice.ts), or a
 * scheduled or autopilot post did not go out (services/social/postFailure.ts),
 * or Cue lost access to a connected account or will soon
 * (services/social/accountLoss.ts, expiryWatch.ts), or a producer ended the
 * host's show and the recap is ready (socket/handlers/sessionHandlers.ts), or
 * someone asks to copy your voice (services/voiceClone/voices.ts).
 * Rows go by themselves
 * after 90 days.
 */

export const NOTIFICATION_KINDS = [
  'export_ready', 'export_failed', 'take_ready', 'upload_failed', 'transcript_ready', 'clips_ready', 'guest_joined',
  'comment_mention', 'comment_reply', 'comment_new', 'approval_request', 'approval_decision', 'upload_unfinished',
  'engage_flagged', 'webhook_disabled', 'post_failed', 'account_reconnect', 'account_expiring', 'show_recap', 'voice_consent',
  // Webinar registrants did not reach the host's CRM (services/crm/sync.ts).
  'crm_sync_failed',
  // A verified custom or SSO domain's DNS records went missing, or Cue unverified it (services/domainRecheckNotice.ts).
  'domain_check',
  // Collaboration: an approval is due tomorrow or overdue (services/approvals/dueReminders.ts), someone asks to see a show
  // and the answer (services/access/requests.ts), a show was shared with you as a guest (services/access/guests.ts).
  'approval_due', 'access_request', 'access_decision', 'show_shared',
  // Password entry on a review link was paused after too many wrong tries (services/review/linkPassword.ts).
  'review_link_locked',
] as const;
export type NotificationKind = (typeof NOTIFICATION_KINDS)[number];

/**
 * Kinds that also email unless the person turned them off (stored in
 * notificationPrefs.emailOff); every other kind emails only when turned on
 * (notificationPrefs.email). Being @mentioned or answered is what people
 * expect in their inbox (Frame.io, Figma, Linear email them by default). A
 * webhook endpoint turned off stops an integration silently, so its owners are
 * emailed by default too (Stripe emails when it disables an endpoint).
 */
export const EMAIL_BY_DEFAULT: ReadonlyArray<NotificationKind> = [
  'comment_mention', 'comment_reply', 'approval_request', 'approval_decision', 'webhook_disabled',
  // A post that did not go out, or an account Cue can no longer post to, must never fail silently (Buffer and Later email both).
  'post_failed', 'account_reconnect', 'account_expiring',
  // Someone asks to copy your voice: the consent link reaches you only this way (services/voiceClone/voices.ts).
  'voice_consent',
  // Leads that never reach the CRM are lost sales; Livestorm and HubSpot email on a failed sync.
  'crm_sync_failed',
  // A lapsed SSO domain stops requiring single sign-on; a lapsed custom domain takes public pages down (owners and admins).
  'domain_check',
  // Collaboration (Ziflow and Filestage email due reminders; Figma and Google Drive email access requests and shares).
  'approval_due', 'access_request', 'access_decision', 'show_shared',
  // Someone is guessing a review link's password: the owner should know at once (security review 2026-12-20).
  'review_link_locked',
];

export const NOTIFICATION_TTL_SECONDS = 90 * 24 * 3600;

export interface INotification extends Document {
  userId: mongoose.Types.ObjectId;
  kind: NotificationKind;
  title: string;
  body?: string;
  link?: string;
  read: boolean;
  /** One row per event: the same job finishing twice (a retry) does not show twice. */
  dedupeKey: string;
  /** Where a changing event stands (upload_unfinished: stalled, gaps, failed), so a later step retitles the line instead of adding one. */
  stage?: string;
  /** Waiting for this person's batched email (utils/notifyBatch.ts, services/notifyDigest.ts). */
  emailPending?: boolean;
  /** The digest pass that took it (one send per line, never twice). */
  digestClaim?: string;
  createdAt: Date;
  updatedAt: Date;
}

const notificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    kind: { type: String, enum: NOTIFICATION_KINDS, required: true },
    title: { type: String, required: true, maxlength: 200 },
    body: { type: String, maxlength: 500 },
    link: { type: String, maxlength: 500 },
    read: { type: Boolean, default: false },
    dedupeKey: { type: String, required: true, maxlength: 200 },
    stage: { type: String, maxlength: 20 },
    emailPending: { type: Boolean },
    digestClaim: { type: String, maxlength: 40 },
  },
  { timestamps: true },
);

notificationSchema.index({ userId: 1, dedupeKey: 1 }, { unique: true });
notificationSchema.index({ userId: 1, _id: -1 });
notificationSchema.index({ userId: 1, read: 1 });
notificationSchema.index({ emailPending: 1, userId: 1, createdAt: 1 }, { partialFilterExpression: { emailPending: true } });
notificationSchema.index({ digestClaim: 1 }, { sparse: true });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: NOTIFICATION_TTL_SECONDS });

export const Notification = mongoose.model<INotification>('Notification', notificationSchema);
