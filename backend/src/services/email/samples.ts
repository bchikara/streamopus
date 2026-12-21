import { billingLinksFor, billingMail } from '../billing/billingEmails';
import { trialMail } from '../billing/trialEmails';
import { lifecycleLinksFor, lifecycleMail, type LifecycleData } from '../lifecycle/lifecycleEmails';
import type { NotificationKind } from '../../models/Notification';
import { notificationOf, type EmailKind } from './catalog';
import type { RenderedEmail } from './layout';
import {
  accountExistsMail, emailChangeConfirmMail, emailChangedMail, emailChangeRequestedMail, emailChangeTakenMail,
  passwordChangedMail, passwordResetMail, signInMethodAddedMail, signInMethodRemovedMail, passwordAddedMail, verifyEmailMail,
} from './templates/account';
import { notificationMail } from './templates/notification';
import { contactFormMail, supportReplyMail, supportTeamMail } from './templates/support';
import { cancelEmail, inviteEmail } from '../inviteEmail';
import { showGuestEmail, workspaceInviteEmail } from '../workspaceEmail';
import { digestMail } from './templates/digest';
import { confirmMail as reviewConfirmSample, replyMail as reviewReplySample } from './templates/reviewReply';
import { webinarMail } from '../webinarEmails';
import { certificateMail } from '../certificateEmail';
import { meetingFollowUpMail, meetingReminderMail } from './templates/meeting';
import { contentExportReadyMail } from './templates/contentExport';
import { newSignInMail, twoStepChangedMail } from './templates/security';
import { memberMail, type MemberMailKind } from './templates/members';
import { purchaseLinksMail, purchaseMail } from './templates/purchases';
import { bookingMail, type BookingMailKind } from './templates/booking';
import { accountRestoredMail, accountSuspendedMail, accountWarningMail, contentRestoredMail, contentTakenDownMail, dmcaCounterMail } from './templates/trust';

/**
 * Every email kind rendered with sample data: the dev preview page
 * (GET /api/dev/emails) shows these, and the checks render each one with a
 * hostile string in every place a person can type, to prove it is escaped.
 * `who` stands in for every person-provided value (names, titles, notes,
 * comments); links stay fixed so only escaping is under test.
 */

export interface SampleText { who: string; title: string; note: string }

export const DEFAULT_SAMPLE: SampleText = { who: 'Sam Rivera', title: 'Weekly show, episode 12', note: 'Can we tighten the intro by ten seconds?' };

const APP = 'https://app.cue.example';
const link = (path: string) => `${APP}${path}`;
const PREFS = link('/dashboard/settings?s=notifications');
const UNSUB = 'https://api.cue.example/api/email/unsubscribe/sample-token';
const LINKS = billingLinksFor(APP);
const LIFE = lifecycleLinksFor(APP);
const ON = new Date('2027-01-05T00:00:00Z');
const life = (d: LifecycleData): Render => (s) => lifecycleMail(d, s.who, LIFE);
const memberSample = (kind: MemberMailKind): Render => (s) => memberMail({ kind, creator: s.who, tier: s.title, price: '$5.00 a month', date: 'January 5, 2027', link: link('/members/sample') });
const bookingSample = (kind: BookingMailKind, to: 'guest' | 'host' = 'guest'): Render => (s) => bookingMail({
  kind, to, show: s.title, host: s.who, guest: s.who, when: 'Tuesday, December 2 at 3:00 PM EST', was: 'Monday, December 1 at 3:00 PM EST',
  link: link('/join/AbCdEf123?b=sample'), manageLink: link('/booking/sample'), releaseDue: true, guestsLink: link('/dashboard/settings?s=guests'), topics: s.note, cancelledBy: 'guest',
});
const METERS = [{ name: 'AI hours', used: 8.4 * 3600, limit: 10 * 3600 }];

const NOTIFY_SAMPLE: Record<NotificationKind, (s: SampleText) => { title: string; body?: string; quoted?: boolean }> = {
  export_ready: (s) => ({ title: `${s.title} is exported`, body: 'Your file is ready to download.' }),
  export_failed: (s) => ({ title: `${s.title} could not be exported`, body: 'The export stopped while drawing the captions. Try again.' }),
  take_ready: (s) => ({ title: `${s.title} is ready to edit` }),
  upload_failed: (s) => ({ title: `${s.title} could not be prepared`, body: 'The file has no picture or sound Cue can read.' }),
  transcript_ready: (s) => ({ title: `The transcript of ${s.title} is ready` }),
  clips_ready: (s) => ({ title: `4 clip ideas found in ${s.title}` }),
  guest_joined: (s) => ({ title: `${s.who} joined ${s.title}`, body: 'As a producer.' }),
  comment_mention: (s) => ({ title: `${s.who} mentioned you on ${s.title}`, body: s.note, quoted: true }),
  comment_reply: (s) => ({ title: `${s.who} replied on ${s.title}`, body: s.note, quoted: true }),
  comment_new: (s) => ({ title: `${s.who} commented on ${s.title}`, body: s.note, quoted: true }),
  approval_request: (s) => ({ title: `${s.who} asked you to approve ${s.title}`, body: s.note, quoted: true }),
  approval_decision: (s) => ({ title: `${s.who} approved ${s.title}`, body: s.note, quoted: true }),
  upload_unfinished: (s) => ({ title: `${s.who}'s recording of ${s.title} is still uploading`, body: 'It stopped 20 minutes ago. It picks up again when they reopen Cue.' }),
  engage_flagged: (s) => ({ title: `A comment on ${s.title} needs a look`, body: 'Cue flagged it as abusive and kept it out of the reply queue.' }),
  post_failed: (s) => ({ title: `Your post to YouTube did not go out: ${s.title}`, body: 'YouTube refused the video: its title is too long. Change it and press Try again.' }),
  account_reconnect: (s) => ({ title: `Reconnect YouTube: Cue can no longer post to ${s.title}`, body: 'Your YouTube sign-in ran out or was removed. 2 posts are waiting; they stay in the queue and go out once you reconnect.' }),
  account_expiring: (s) => ({ title: 'Reconnect TikTok within 5 days', body: `TikTok ends Cue's access to ${s.title} on Friday, December 12. Reconnect before then so scheduled posts keep going out.` }),
  show_recap: (s) => ({ title: `${s.who} ended ${s.title}. See the recap`, body: 'Uploads, clips coming and the stream, in one place.' }),
  voice_consent: (s) => ({ title: `${s.who} asks to make an AI copy of your voice`, body: 'Nothing is made unless you open this, sign in and say the consent sentence yourself. Ignore it to say no.' }),
  crm_sync_failed: (s) => ({ title: `Some registrants did not reach HubSpot: ${s.title}`, body: 'HubSpot refused the contact: a required property is missing. Open the webinar to see who and press Retry.' }),
  review_link_locked: (s) => ({ title: 'Password entry on a review link is paused', body: `Someone tried more than 200 wrong passwords on your review link for ${s.title} in an hour. Nobody can enter a password there for an hour. Change the password to reopen it now (share the new one only with your reviewers), or turn the link off.` }),
  domain_check: (s) => ({ title: `Cue can no longer find the DNS records for ${s.title}`, body: 'The records that prove the single sign-on domain acme.com are missing. If they are still missing after 3 days, sign-ins on it no longer go through single sign-on and it no longer requires it. Put them back, or verify the domain again in Settings.' }),
  approval_due: (s) => ({ title: `Due tomorrow: approve ${s.title}`, body: `${s.who} asked for it by Friday, December 12.` }),
  access_request: (s) => ({ title: `${s.who} asks to see ${s.title}`, body: s.note, quoted: true }),
  access_decision: (s) => ({ title: `You can now open ${s.title}`, body: 'As a commenter.' }),
  show_shared: (s) => ({ title: `${s.who} shared ${s.title} with you`, body: 'You can comment on it. You do not join their workspace.' }),
  webhook_disabled: (s) => ({ title: `Cue turned off a webhook endpoint in ${s.title}`, body: 'hooks.example.com failed every delivery for 3 days. Fix it, then turn it back on in Settings > Developer; Resend any events it missed.' }),
};

type Render = (s: SampleText) => RenderedEmail;

const invite = (variant: 'invite' | 'update' | 'reminder-day'): Render => (s) => inviteEmail({
  host: s.who, title: s.title, role: 'guest', link: link('/join/AbCdEf123'), when: 'Tuesday, December 2 at 3:00 PM EST', note: s.note,
  variant, ...(variant === 'reminder-day' ? { stopRemindersLink: UNSUB } : {}),
});

const webinar = (kind: 'confirm' | 'reminder' | 'live' | 'replay' | 'resume'): Render => (s) => webinarMail({
  kind, host: s.who, title: s.title, name: s.who, when: 'Tuesday, December 2 at 3:00 PM EST', watchLink: link('/watch/sample'),
  unsubscribeLink: link('/watch/sample?unsubscribe=1'), lead: 'tomorrow', expires: 'January 2', accent: '#3B5BFF',
});

const RENDER: Record<Exclude<EmailKind, `notify_${string}`>, Render> = {
  verify_email: (s) => verifyEmailMail({ name: s.who, link: link('/verify/sample') }),
  password_reset: (s) => passwordResetMail({ name: s.who, link: link('/reset-password?token=sample') }),
  password_changed: (s) => passwordChangedMail({ name: s.who, resetLink: link('/forgot-password') }),
  account_exists: (s) => accountExistsMail({ name: s.who, signInLink: link('/signin') }),
  sign_in_method_added: (s) => signInMethodAddedMail({ name: s.who, provider: 'google', resetLink: link('/forgot-password') }),
  billing_started: (s) => billingMail({ kind: 'started', plan: 'creator' }, s.who, LINKS),
  billing_changed: (s) => billingMail({ kind: 'changed', from: 'creator', to: 'pro' }, s.who, LINKS),
  billing_payment_failed: (s) => billingMail({ kind: 'payment_failed', graceEnds: new Date('2026-12-08T00:00:00Z') }, s.who, LINKS),
  billing_recovered: (s) => billingMail({ kind: 'recovered' }, s.who, LINKS),
  billing_canceled: (s) => billingMail({ kind: 'canceled', plan: 'pro' }, s.who, LINKS),
  billing_downgraded: (s) => billingMail({ kind: 'downgraded', plan: 'pro' }, s.who, LINKS),
  billing_cancel_scheduled: (s) => billingMail({ kind: 'cancel_scheduled', plan: 'pro', endsAt: ON }, s.who, LINKS),
  billing_reactivated: (s) => billingMail({ kind: 'reactivated', plan: 'pro', renewsAt: ON }, s.who, LINKS),
  billing_renewal_reminder: (s) => billingMail({ kind: 'renewal_reminder', plan: 'pro', interval: 'year', renewsAt: ON, amount: { cents: 46800, currency: 'usd' } }, s.who, LINKS),
  billing_trial_ending: (s) => billingMail({ kind: 'trial_ending', plan: 'creator', trialEnd: ON, amount: { cents: 2900, currency: 'usd', estimate: true } }, s.who, LINKS),
  trial_started: (s) => trialMail({ kind: 'trial_started', trialEndsAt: ON }, s.who, LINKS),
  trial_three_days: (s) => trialMail({ kind: 'trial_three_days', trialEndsAt: ON }, s.who, LINKS),
  trial_ends_tomorrow: (s) => trialMail({ kind: 'trial_ends_tomorrow', trialEndsAt: ON }, s.who, LINKS),
  trial_ended: (s) => trialMail({ kind: 'trial_ended', trialEndsAt: ON }, s.who, LINKS),
  readonly_cleanup_warning: (s) => trialMail({ kind: 'readonly_cleanup_warning', trialEndsAt: ON, moveAt: ON }, s.who, LINKS),
  lifecycle_welcome: life({ kind: 'welcome' }),
  lifecycle_first_show: life({ kind: 'first_show' }),
  lifecycle_first_clips: life({ kind: 'first_clips' }),
  lifecycle_invite_guest: life({ kind: 'invite_guest' }),
  lifecycle_usage_near: life({ kind: 'usage_near', meters: METERS, plan: 'Creator', resets: 'January 1' }),
  lifecycle_usage_reached: life({ kind: 'usage_reached', meters: [{ name: 'Storage', used: 101e9, limit: 100e9 }], plan: 'Creator', resets: 'January 1' }),
  lifecycle_digest: life({ kind: 'digest', numbers: { clips: 12, posts: 5, views: 4810 }, week: '2026-W49' }),
  lifecycle_winback: life({ kind: 'winback' }),
  content_export_ready: (s) => contentExportReadyMail({ name: s.who, covers: `the workspace "${s.title}"`, parts: 3, links: 1, size: '5.4 GB', expires: 'Sunday, December 13', link: link('/dashboard/settings?s=privacy#download-content') }),
  sign_in_method_removed: (s) => signInMethodRemovedMail({ name: s.who, provider: 'github' }),
  password_added: (s) => passwordAddedMail({ name: s.who, resetLink: link('/forgot-password') }),
  email_change_confirm: (s) => emailChangeConfirmMail({ name: s.who, link: link('/email-change/sample') }),
  email_change_requested: (s) => emailChangeRequestedMail({ name: s.who, newEmail: `${s.who}@new.example`, resetLink: link('/forgot-password') }),
  email_change_taken: () => emailChangeTakenMail(),
  email_changed: (s) => emailChangedMail({ name: s.who, newEmail: `${s.who}@new.example` }),
  session_invite: invite('invite'),
  session_update: invite('update'),
  session_reminder: invite('reminder-day'),
  session_cancelled: (s) => cancelEmail({ host: s.who, title: s.title, when: 'Tuesday, December 2 at 3:00 PM EST', removed: false }),
  collab_digest: (s) => digestMail({ lines: [{ title: `${s.who} commented on ${s.title}`, body: s.note, url: link('/dashboard/edit/sample?comment=1') }, { title: `${s.who} approved ${s.title}`, url: link('/dashboard/edit/sample?export=1') }], inboxUrl: link('/dashboard'), preferencesUrl: link('/dashboard/settings?s=notifications') }),
  review_reply: (s) => reviewReplySample({ who: s.who, what: s.title, reply: s.note, url: link('/review/sample?comment=1') }),
  review_reply_confirm: () => reviewConfirmSample({ url: link('/review-email/confirm/sample'), stopUrl: link('/review-email/stop/sample') }),
  show_guest_invite: (s) => showGuestEmail({ inviter: s.who, show: s.title, role: 'commenter', link: link('/dashboard/projects/sample'), email: 'you@cue.example' }),
  workspace_invite: (s) => workspaceInviteEmail({ inviter: s.who, workspace: s.title, role: 'editor', link: link('/team-invite/sample'), email: 'you@cue.example' }),
  booking_confirmed: bookingSample('confirmed'),
  booking_host_new: bookingSample('confirmed', 'host'),
  booking_moved: bookingSample('moved'),
  booking_cancelled: bookingSample('cancelled'),
  booking_reminder: bookingSample('reminder-day'),
  member_welcome: memberSample('welcome'),
  member_renewal_reminder: memberSample('renewal'),
  member_cancel_scheduled: memberSample('cancel_scheduled'),
  member_ended: memberSample('ended'),
  member_link: memberSample('link'),
  purchase_access: (s) => purchaseMail({ kind: 'access', creator: s.who, title: s.title, price: '$12.00', what: 'file', link: link('/buy/sample') }),
  purchase_links: (s) => purchaseLinksMail({ creator: s.who, items: [{ title: s.title, link: link('/buy/sample') }] }),
  purchase_refunded: (s) => purchaseMail({ kind: 'refunded', creator: s.who, title: s.title, price: '$12.00', what: 'video', link: link('/buy/sample') }),
  webinar_confirm: webinar('confirm'),
  webinar_ticket_resume: webinar('resume'),
  webinar_reminder: webinar('reminder'),
  webinar_live: webinar('live'),
  webinar_replay: webinar('replay'),
  webinar_certificate: (s) => certificateMail({
    host: s.who, title: s.title, name: s.who, code: 'CUE-7K2M-9QXA-4RTD', verifyLink: link('/certificates/CUE-7K2M-9QXA-4RTD'),
    unsubscribeLink: link('/watch/sample?unsubscribe=1'), accent: '#C7F000',
  }),
  support_team: (s) => supportTeamMail({
    who: s.who, role: 'guest', isNew: true, body: s.note, diagnostics: ['Page: green room', 'Browser: Chrome 131 on macOS', 'Camera: allowed'],
    replyEmail: 'sam@cue.example', threadId: '6650f0c2a1b2c3d4e5f60718', inboxLink: link('/support/inbox?thread=6650f0c2a1b2c3d4e5f60718'),
  }),
  support_reply: (s) => supportReplyMail({ body: s.note, link: link('/dashboard?support=open'), inbound: true }),
  meeting_followup: (s) => meetingFollowUpMail({
    host: s.who, meeting: s.title, day: 'Wednesday, November 25', subject: `Notes from ${s.title}`,
    body: `Hi everyone,\n\n${s.note}\n\nAction items\n- Send the budget (due Fri, Dec 4)`, stopLink: UNSUB,
  }),
  meeting_reminder: (s) => meetingReminderMail({ host: s.who, meeting: s.title, day: 'Wednesday, November 25', item: s.note, link: link('/dashboard/library/meeting/sample'), stopLink: UNSUB }),
  contact_form: (s) => contactFormMail({ name: s.who, email: 'sam@cue.example', topic: 'support', message: s.note }),
  content_taken_down: (s) => contentTakenDownMail({ name: s.who, title: s.title, reason: 'It was reported for harassment.', dmca: false, appealLink: link('/dashboard?support=open') }),
  content_restored: (s) => contentRestoredMail({ name: s.who, title: s.title, link: link('/dashboard/library') }),
  account_warning: (s) => accountWarningMail({ name: s.who, title: s.title, note: s.note, link: link('/terms') }),
  account_suspended: (s) => accountSuspendedMail({ name: s.who, reason: 'Several of your items were reported and removed.', link: link('/contact') }),
  account_unsuspended: (s) => accountRestoredMail({ name: s.who, link: link('/signin') }),
  new_sign_in: (s) => newSignInMail({ name: s.who, device: 'Chrome on macOS', place: 'Germany', when: 'December 10, 2026 at 09:14 UTC', method: 'password and code', securityLink: link('/dashboard/settings?s=security') }),
  two_step_changed: (s) => twoStepChangedMail({ name: s.who, change: 'recovery-used', recoveryLeft: 9, securityLink: link('/dashboard/settings?s=security') }),
  dmca_counter_notice: (s) => dmcaCounterMail({ name: s.who, work: s.title, restoreAfter: 'Monday, December 21', counter: s.note }),
};

/** One kind rendered with sample text. */
export function sampleEmail(kind: EmailKind, s: SampleText = DEFAULT_SAMPLE): RenderedEmail {
  const n = notificationOf(kind);
  if (n) return notificationMail({ ...NOTIFY_SAMPLE[n](s), url: link('/dashboard/library/sample'), preferencesUrl: PREFS });
  return RENDER[kind as keyof typeof RENDER](s);
}
