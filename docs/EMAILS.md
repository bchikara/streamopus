# Cue emails

Every email Cue sends, how they look, which headers they carry, and what the owner has to set up before production. The machine-readable copy of the inventory is `backend/src/services/email/catalog.ts`; the check `services/email/__checks__/emails.check.ts` fails if a kind is missing from this page.

**Preview them all:** with the backend running locally, open `https://localhost:8000/api/dev/emails` (index with subject, headers, HTML and plain-text links for every kind, sample data). The route is not mounted when `NODE_ENV=production` and answers 404 there even if it were.

## Inventory (89 kinds)

Required = cannot be turned off (account security, something the person just asked for, a direct invite from a person). Optional = carries a one-click unsubscribe mapped to the setting in the last column.

### Account (all required, Auto-Submitted)

| Kind | Sent when | From the code | To |
|---|---|---|---|
| `verify_email` | sign-up, or "resend verification" | `controllers/authController.ts`, `userSessionController.ts` -> `services/authEmails.ts` | the new account |
| `password_reset` | "forgot password" | `controllers/passwordController.ts` | the account |
| `password_changed` | password reset or change | `controllers/passwordController.ts` | the account |
| `account_exists` | sign-up with an address that already has an account (same HTTP answer, no enumeration) | `controllers/authController.ts` | the existing account |
| `sign_in_method_added` | Google/GitHub sign-in linked to an existing account | `controllers/oauthController.ts` | the account |
| `billing_started` | Paid plan (or trial) started | `services/billing/webhookStore.ts` (Stripe webhook) | the account |
| `billing_changed` | Plan changed | `services/billing/webhookStore.ts` | the account |
| `billing_payment_failed` | Payment failed; says when the grace period ends | `services/billing/webhookStore.ts` | the account |
| `billing_recovered` | Payment went through after a failure | `services/billing/webhookStore.ts` | the account |
| `billing_canceled` | Subscription ended: the account is read-only (watch and download), files kept at least 90 days; offers the download | `services/billing/webhookStore.ts` | the account |
| `billing_downgraded` | Read-only after the grace period of a failed payment; says nothing is deleted and offers the download | `services/billing/webhookStore.ts` | the account |
| `billing_cancel_scheduled` | Cancelled at the end of the period (Settings > Plan & billing, or Stripe's portal): end date, "you will not be charged again", content kept, Download all my content, one-click Reactivate | `services/billing/billingAccount.ts setCancel` (at once) or the webhook, whichever is first; never both | the account |
| `billing_reactivated` | A scheduled cancel was undone | same | the account |
| `billing_renewal_reminder` | Before every renewal: 7 days ahead for yearly plans, 3 for monthly; the amount (Stripe's invoice preview, else the list price "plus any tax"), the date, Manage billing and Cancel the plan links. Not sent when the plan is set to end | `services/billing/renewalReminders.ts` (hourly, `queues/lifecycleQueue.ts`; once per period end) | the account |
| `billing_trial_ending` | 3 days before a free trial turns into a charge (only when `STRIPE_TRIAL_DAYS` > 0) | same | the account |
| `trial_started` | The 14-day trial started (no card): what is included, the trial caps, the end date | `services/billing/trialPass.ts` (hourly, in the lifecycle tick; once per trial) | the account |
| `trial_three_days` | 3 days left in the trial; what read-only means | same | the account |
| `trial_ends_tomorrow` | The trial ends tomorrow; the cheapest plan price from config/plans.ts | same | the account |
| `trial_ended` | Trial ended: read-only (sign in, watch, download), files kept at least 90 days, Choose a plan, Download all my content | same | the account |
| `readonly_cleanup_warning` | 7 days before a read-only account's recordings move to the Trash (90 days read-only; only with `READONLY_CLEANUP`) | same; the move waits 7 days after this email | the account |
| `content_export_ready` | "Download all my content" finished (once per export; the button opens Settings, no download link in the email) | `services/contentExport/notify.ts` | the person who asked |
| `sign_in_method_removed` | Google/GitHub unlinked in Settings > Account | `services/authEmails.ts` (identity unlink) | the account |
| `password_added` | A password added to an account that only signed in with Google/GitHub | `services/authEmails.ts` (add password) | the account |
| `email_change_confirm` | email change requested | `controllers/emailChangeController.ts` | the new address |
| `email_change_requested` | email change requested | `controllers/emailChangeController.ts` | the old address |
| `email_change_taken` | change to an address that already has an account | `controllers/emailChangeController.ts` | the new address |
| `email_changed` | change confirmed (Reply-To support) | `controllers/emailChangeController.ts` | the old address |
| `content_taken_down` | staff took down an item after a report or a DMCA notice; says why and how to appeal (support, or the counter-notice link for copyright) (Reply-To support) | `services/trust/notify.ts` | the item's owner |
| `content_restored` | a taken-down item is back (appeal upheld, or restored after a counter-notice) (Reply-To support) | `services/trust/notify.ts` | the item's owner |
| `account_warning` | staff warned the owner about reported content; nothing removed (Reply-To support) | `services/trust/notify.ts` | the item's owner |
| `account_suspended` | the account was paused by staff or the repeat-infringer rule, with how to appeal (Reply-To support) | `services/trust/notify.ts` | the account |
| `new_sign_in` | a finished sign-in from a device (cookie) or country never seen on the account before; not the first sign-in (Reply-To support) | `services/twoStep/signIns.ts` | the account |
| `two_step_changed` | two-step sign-in turned on or off, a recovery code used to sign in, new recovery codes, or reset by Cue staff (Reply-To support) | `services/twoStep/notify.ts` | the account |
| `account_unsuspended` | the account is active again (Reply-To support) | `services/trust/notify.ts` | the account |

### Sessions and team

| Kind | Sent when | From the code | To | Unsubscribe |
|---|---|---|---|---|
| `session_invite` | host invites a guest/producer (calendar REQUEST attached when booked ahead) | `controllers/inviteController.ts` -> `services/sessionInvites.ts` | invitee | required |
| `session_update` | a booked session moves (REQUEST, SEQUENCE+1) | `services/bookingChanges.ts` | invitees | required |
| `session_reminder` | a day and an hour before | `services/inviteReminders.ts` | invitees | optional: that invitee's reminders for that booking (`Session.invitees[].remindersOffAt`) |
| `session_cancelled` | booking cancelled/deleted, or a person removed (CANCEL attached) | `services/bookingChanges.ts` | invitees | required |
| `workspace_invite` | someone invites a teammate (7-day link) | `services/workspaceMembers.ts` | invitee | required |
| `show_guest_invite` | someone shares one show with an address that has no Cue account yet (commenter or editor guest; an existing account gets `notify_show_shared` instead) | `services/access/guests.ts` | invitee | required |

### Notifications (all optional; unsubscribe = that notification kind in Settings > Notifications)

Each is the email copy of an inbox line from `services/notify.ts`, sent only when the person wants that kind by email (`notificationPrefs`). Default on: mentions, replies, approval requests and decisions, and a webhook endpoint turned off. Everything else is off until the person turns it on.

| Kind | Sent when | From the code | Default |
|---|---|---|---|
| `notify_export_ready` | export finished | `services/export/exportStore.ts` -> `notifyEvents.ts` | off |
| `notify_export_failed` | export failed | same | off |
| `notify_take_ready` | an added file is ready to edit | `services/media/prepare.ts`, `queues/takeAssemblyQueue.ts`, `multitrack/multitrackJob.ts` | off |
| `notify_upload_failed` | an added file could not be read | same | off |
| `notify_transcript_ready` | transcript done | `queues/transcriptionQueue.ts` | off |
| `notify_clips_ready` | clip ideas found | `queues/clipDetectionQueue.ts` | off |
| `notify_guest_joined` | someone came in by the guest/producer link | `controllers/sessionEntryController.ts` | off |
| `notify_comment_mention` | @mentioned in a review comment | `services/review/commentNotify.ts` | on |
| `notify_comment_reply` | reply to your comment | same | on |
| `notify_comment_new` | new comment on your work | same | off |
| `notify_approval_request` | asked to approve | `services/approvals/notify.ts` | on |
| `notify_approval_decision` | approved / changes requested | same | on |
| `notify_upload_unfinished` | someone's take upload stalled, has gaps or failed | `services/uploadNotice.ts` | off |
| `notify_engage_flagged` | a comment on a published post was flagged as abusive (to owners/admins) | `services/engage/flag.ts` | off |
| `notify_webhook_disabled` | Cue turned a webhook endpoint off after 3 days of failed deliveries (to workspace owners; once per turn-off) | `services/webhooks/attempt.ts` -> `disabledNotice.ts` | on |
| `notify_review_link_locked` | password entry on a review link was paused after more than 200 wrong tries in an hour (to the link's owner, once per hour) | `services/review/linkPassword.ts` | on |
| `notify_domain_check` | a verified custom or SSO domain's DNS records went missing (once per run of misses), or Cue unverified it after 3 days of misses (to workspace owners and admins) | `services/domainRecheck.ts` -> `domainRecheckNotice.ts` | on |
| `notify_post_failed` | a scheduled or autopilot post stopped for good (the platform refused it, or 5 tries failed), with the platform's reason in plain words (to the post's author) | `services/social/runPost.ts` -> `postFailure.ts` | on |
| `notify_account_reconnect` | Cue lost access to a connected account (sign-in ran out or was removed); its waiting posts are held, not dropped (to whoever connected it and everyone with a post waiting on it; once per loss) | `services/social/accountLoss.ts` | on |
| `notify_account_expiring` | a connected account's sign-in ends within `SOCIAL_EXPIRY_WARN_DAYS` (default 7) days (same people; once per end date) | `services/social/expiryWatch.ts` | on |
| `notify_show_recap` | a producer ended the host's show (the host; once per session) | `socket/handlers/sessionHandlers.ts` | off |
| `notify_voice_consent` | someone in a workspace asks to make an AI copy of this person's voice; carries the only copy of the consent link (to the voice's owner) | `services/voiceClone/voices.ts` | on |
| `review_reply` | someone else replied in a thread a review-link reviewer without an account wrote in, and that reviewer gave and CONFIRMED an address on the review page (opt-in, per link, double opt-in) | `services/review/replyEmail.ts` (from `commentNotify.ts`) | on once opted in (unsubscribe = the address is deleted) |
| `review_reply_confirm` | a review-link reviewer gave an address for reply emails: a single-use link (a day) to confirm it; carries nothing about the work; at most once per 10 minutes per reviewer and link, and per address 1 per 10 minutes and 3 a day across links, 10 an hour per connection; footer "Didn't ask for this? Stop these emails" suppresses the address | `services/review/replyEmail.ts` | required (the person asked) |
| `collab_digest` | comment, reply, approval, due, access and share lines the person has not read in Cue, batched per person every 15 minutes (default), hourly or daily (Settings > Notifications "Comment and approval emails"); @mentions are never batched; nothing when all were read | `services/notifyDigest.ts` (collab tick) | on (unsubscribe = batch off) |
| `notify_approval_due` | an approval request with a due date is due within a day, and again once it is overdue (to the approvers still waiting, and the person who asked once overdue); never after it is decided or withdrawn | `services/approvals/dueReminders.ts` | on |
| `notify_access_request` | a signed-in person asks to see a show (from the show's no-access page or a closed review link) (to workspace owners and admins) | `services/access/requests.ts` | on |
| `notify_access_decision` | an owner or admin let them in (with the role) or said no | same | on |
| `notify_show_shared` | someone shared one show with this person as a commenter or editor guest | `services/access/guests.ts` | on |
| `notify_crm_sync_failed` | webinar registrants could not be sent to the host's HubSpot, Salesforce or Mailchimp (refused, gave up after retries, or access lost), with the reason in plain words; at most once a day per webinar and CRM (to the host) | `services/crm/sync.ts` | on |

### Webinars (unsubscribe = that registrant's "Stop emails about this event", `Registrant.unsubscribedAt`)

| Kind | Sent when | From the code | Required? |
|---|---|---|---|
| `webinar_confirm` | registration (or registering again: the link goes to the mailbox, never the screen); calendar PUBLISH attached | `services/webinarService.ts register` | required (footer still has the stop link) |
| `webinar_ticket_resume` | a paid page is registered again (email only, no key from the paying tab) while that address's checkout is still open: the button is that checkout; at most once per 10 minutes per registration | `services/payments/ticketSales.ts retryPaid` | required (footer still has the stop link) |
| `webinar_reminder` | host's offsets (default a week, a day, an hour) | `services/webinarReminders.ts` | optional |
| `webinar_live` | the stream starts | `services/webinarReminders.ts`, `startEgress` | optional |
| `webinar_replay` | replay is ready | `services/webinarReminders.ts` | optional |
| `webinar_certificate` | certificate issued with auto-send, or host resends (PDF attached) | `services/certificateService.ts`, `controllers/certificateHostController.ts` | optional |

### Creators' members (all required, Auto-Submitted; to fans who joined a creator's membership, no Cue account needed)

| Kind | Sent when | From the code | To |
|---|---|---|---|
| `member_welcome` | the first payment of a membership went through: tier, price, next payment date, and the member page link (their own key; one-click cancel, members-only shows) | `services/money/moneyWebhook.ts` (Connect webhook), once per membership | the member |
| `member_renewal_reminder` | 3 days before each monthly renewal: amount, date, "Manage or cancel" link; never when set to end | `services/money/memberReminders.ts` (hourly lifecycle tick; once per period end) | the member |
| `member_cancel_scheduled` | the member cancelled (member page one-click, or Stripe's portal): access until the period end, "you will not be charged again", keep it with one click | `services/money/memberPortal.ts` (at once) or the webhook, whichever is first | the member |
| `member_ended` | the subscription ended (period end after a cancel, failed payments, or the creator left): no more charges, access closed | `services/money/moneyWebhook.ts` | the member |
| `member_link` | "Email me my member link" on a members-only page or the creator page; sent only when that address has a live membership of that creator, at most once per 10 minutes; the page says the same either way | `services/money/memberPortal.ts emailMemberLink` | the member |
| `purchase_access` | a product or pay-per-view payment went through: title, price and the buyer's own link (`/buy/<key>`) | `services/money/purchases.ts` (Connect webhook), once per purchase | the buyer |
| `purchase_links` | "Email me my links" on a product page; sent only when that address has a paid purchase from that creator, at most once per 10 minutes; the page says the same either way | `services/money/purchases.ts emailPurchaseLinks` | the buyer |
| `purchase_refunded` | the creator refunded a purchase (Cue or their Stripe Dashboard): access ended | `services/money/purchases.ts` | the buyer |

### Guest booking (all required, Auto-Submitted; services/guestBooking/emails.ts, template services/email/templates/booking.ts)

| Kind | Sent when | From the code | To |
|---|---|---|---|
| `booking_confirmed` | a guest booked a time on a show's booking page: time in their zone, studio link (carries their booking key, so the green room can offer the release), reschedule/cancel link, sign-the-release link when due; calendar REQUEST with the session's own invite UID | `services/guestBooking/book.ts` | the guest |
| `booking_host_new` | the same booking, to the host: who, when in the host's zone, the guest's topics; calendar REQUEST with a per-booking host UID | `services/guestBooking/book.ts` | the host |
| `booking_moved` | the guest picked a new time on their booking link: old time struck, new time, updated calendar event (SEQUENCE raised) | `services/guestBooking/manage.ts reschedule` | guest and host |
| `booking_cancelled` | the guest cancelled on their link, or the host from the guest list: calendar CANCEL | `services/guestBooking/manage.ts cancelBooking` | guest and host |
| `booking_reminder` | a day and an hour before (time read from the session, so moves made in the studio are followed; once per start; the day one skipped for a booking made in the last hour) | `services/guestBooking/reminders.ts` (invite reminder tick) | guest and host |

### Support

| Kind | Sent when | To | Reply-To | Auto-Submitted |
|---|---|---|---|---|
| `support_team` | new support thread, or a follow-up (max every 15 min) | `SUPPORT_EMAIL` | the person (when they left an address) | yes |
| `support_reply` | the team answers in the staff inbox (or the key route) | the person's reply address | the signed per-thread inbound address when `SUPPORT_INBOUND_*` is set (the reply lands in the thread), else `SUPPORT_EMAIL` | no (a person wrote it) |
| `contact_form` | public contact form | `CONTACT_INBOX` | the sender | yes |
| `dmca_counter_notice` | the owner sent a counter-notice to a DMCA notice; a copy goes to the complainant with the earliest restore date | the complainant | `SUPPORT_EMAIL` | yes |

### Meetings (unsubscribe = that address's "Stop meeting follow-ups and reminders", `EmailSuppression` reason `unsubscribed` with `kinds`)

| Kind | Sent when | From the code | Required? |
|---|---|---|---|
| `meeting_followup` | the host presses Send on the follow-up they reviewed (never on its own); Reply-To the host | `services/meetingFollowUp.ts`, `controllers/meetingFollowUpController.ts` | optional |
| `meeting_reminder` | 9:00 on an action item's due day in the meeting's time zone, only for items the host turned a reminder on for; to the item's owner, Reply-To the host | `services/meetingReminderSend.ts`, `queues/meetingReminderQueue.ts` | optional |

### Lifecycle (optional; unsubscribe = that topic for the account, `User.notificationPrefs.lifecycleOff`, also in Settings > Notifications "Emails from Cue")

Sent by the hourly `queues/lifecycleQueue.ts` (`services/lifecycle/tick.ts`), each claimed once per (account, kind, key) in `models/LifecycleSend.ts` before it goes; a failed send releases the claim, a suppressed address keeps it. Only to full accounts with a verified address. Rules (pure): `services/lifecycle/lifecycleRules.ts`.

| Kind | Sent when | Topic | Key |
|---|---|---|---|
| `lifecycle_welcome` | an account made in the last 7 days | tips | once |
| `lifecycle_first_show` | 1 to 7 days in, no take and no session | tips | once |
| `lifecycle_first_clips` | the first clip (idea or made) appeared in the last 14 days, account under 60 days | tips | once |
| `lifecycle_invite_guest` | 3 to 30 days in, recorded, never invited anyone | tips | once |
| `lifecycle_usage_near` | 80% of AI hours, streaming or storage this month (accounts with use this month) | usage | the month |
| `lifecycle_usage_reached` | 100% of one of them (then no "near" that month) | usage | the month |
| `lifecycle_digest` | last week's clips made, posts published and the views those posts have; skipped when no clips and no posts | digest | the ISO week |
| `lifecycle_winback` | 30 to 90 days since Cue last saw the account signed in (`User.lastActiveAt`, recorded from this release on); Reply-To support | tips | once |

When a new email is added: add its kind to `catalog.ts`, its sample to `samples.ts`, a row here, and send it with `sendEmail({ kind, ... })` (plus `unsubscribe` for optional kinds). The check fails until all four are done.

## One system

- **Layout** `services/email/layout.ts`: the light tape card (white on `#F6F7F8`, 2px black outline, hard shadow), the Cue wordmark drawn in text, one main button (lime `#C7F000` fill with black text; webinar mail uses the host's brand colour with black or white text chosen for contrast), the link repeated as text under it, and a footer that says why the person got it and, for optional mail, how to stop it. No images at all, so nothing loads on open and nothing can track an open. No link rewriting or click tracking.
- **Plain text** is made from the same spec as the HTML, so every email has a matching text part.
- **Escaping**: templates pass plain strings; the layout escapes every one, and links are limited to http(s) and mailto.
- **Subjects**: sentence case, no emoji, no capitals for emphasis, one line, at most 150 characters (`cleanSubject` strips emoji and control characters as a last guard). A show's own title is kept as the host wrote it.
- **Templates**: account `services/email/templates/account.ts`, notifications `templates/notification.ts`, support/contact `templates/support.ts`, invites `services/inviteEmail.ts`, workspace `services/workspaceEmail.ts`, webinar `services/webinarEmails.ts`, certificate `services/certificateEmail.ts`.

## Headers (`services/email/headers.ts`, applied in `services/email/prepare.ts`)

- `Message-ID: <time.random@EMAIL_MESSAGE_ID_DOMAIN>` (falls back to the From address's domain).
- `Auto-Submitted: auto-generated` and `X-Auto-Response-Suppress: OOF, AutoReply` on automated mail (everything except the support team's hand-written replies).
- `List-Unsubscribe: <https://API/api/email/unsubscribe/TOKEN>` and `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058) on optional mail only. The token is HMAC-signed with `JWT_SECRET` and names exactly one thing (one notification kind of one account, one registrant, one invitee of one booking, or meeting mail to one address). `GET` shows a confirm page (link scanners must not unsubscribe anyone), `POST` turns it off; mail apps POST `List-Unsubscribe=One-Click`.
- `Reply-To`: the person on `support_team` and `contact_form`, `SUPPORT_EMAIL` on `support_reply` and `email_changed`.
- `X-Cue-Kind`: the kind, for provider tagging and the outbox.
- The outbox JSON (`EMAIL_MODE=outbox`) stores `kind`, `headers` and `messageId` too.

## Suppression list (`models/EmailSuppression.ts`, `services/email/suppression.ts`)

- Checked before every send in `sendEmail`. A hard bounce or a manual entry stops all mail to that address; a spam complaint stops optional mail but still lets account-security mail through. A blocked send throws `EmailSuppressedError` (callers already log failures; invites show it as not sent).
- A meeting unsubscribe link (no account behind the address) adds `reason: 'unsubscribed'` with `kinds: ['meeting_followup', 'meeting_reminder']`: only those kinds stop; a stronger entry already there (bounce, complaint, manual) keeps its reason and gains the kinds.
- Webhook `POST /api/email/events` with header `X-Email-Webhook-Key: $EMAIL_WEBHOOK_SECRET` and body `{ "type": "bounce" | "complaint", "email": "...", "permanent": true, "detail": "550 5.1.1" }`. Soft bounces (`permanent: false`) are only logged. Without the secret the route is 404. Each provider's own webhook format needs a small adapter (or a provider rule) that posts this shape.
- To lift a suppression by hand: delete the row for that address in the `emailsuppressions` collection (`unsuppress()` in the service).

## Production setup (owner)

1. **Pick a provider.** Gmail SMTP (`EMAIL_USER` + app password, the current default) caps at about 500 recipients a day, cannot sign with your own domain's DKIM, and gives no bounce or complaint feed: fine for trying invites, not for launch. Recommended, in order:
   - **Postmark**: best inbox placement for transactional mail, separate "message streams" for transactional vs broadcast (use one for required, one for optional), bounce and spam-complaint webhooks, about $15/month for 10k emails.
   - **Amazon SES**: cheapest at scale (about $0.10 per 1,000), needs production access requested and SNS for bounces/complaints.
   - **Resend**: simple API and dashboard, webhooks for bounces/complaints, free tier 3k/month.
   All speak SMTP, so switching is configuration: set `EMAIL_SMTP_HOST`, `EMAIL_SMTP_PORT` (587, or 465 for TLS), `EMAIL_USER`, `EMAIL_APP_PASSWORD` (the provider's SMTP credentials) and `EMAIL_FROM` (for example `Cue <hello@mail.yourdomain.com>`).
2. **Sending domain.** Use a subdomain such as `mail.yourdomain.com` so marketing tools never share its reputation. Set `EMAIL_MESSAGE_ID_DOMAIN=mail.yourdomain.com`.
3. **DNS records** (values come from the provider's domain page):
   - SPF: `TXT mail.yourdomain.com  "v=spf1 include:<provider's include> -all"` (Postmark: `spf.mtasv.net`; SES: `amazonses.com`; Resend uses its own return-path subdomain). Only one SPF record per name.
   - DKIM: the provider's `TXT` (or `CNAME`) record(s), for example `<selector>._domainkey.mail.yourdomain.com`.
   - Return-Path / bounce domain: the provider's `CNAME` (for example `pm-bounces.mail.yourdomain.com`) so SPF aligns with the From domain.
   - DMARC: `TXT _dmarc.yourdomain.com  "v=DMARC1; p=none; rua=mailto:dmarc@yourdomain.com; adkim=r; aspf=r"`. Watch the reports for two to four weeks, then move to `p=quarantine`, then `p=reject`.
   Gmail and Yahoo require SPF, DKIM, DMARC and one-click unsubscribe from anyone sending 5,000+ messages a day to them; the headers above already meet the unsubscribe part.
4. **Public addresses.** `PUBLIC_API_URL` must be the API's public https address (the unsubscribe links point there). `FRONTEND_URL` is used for every button in the emails.
5. **Bounces and complaints.** Set `EMAIL_WEBHOOK_SECRET`, then point the provider's bounce and spam-complaint webhooks (through a tiny adapter or the provider's custom-payload option) at `https://API/api/email/events` with the header above.
6. **Inboxes.** `SUPPORT_EMAIL` (support chat, and Reply-To of support replies) and `CONTACT_INBOX` (contact form) must be real mailboxes someone reads.
7. **Postal address.** If optional mail is ever used for anything promotional, CAN-SPAM needs a postal address in the footer; the transactional mail here does not.
8. **Before launch:** send each kind to a mail-tester.com address and to Gmail and Outlook test inboxes from the production domain; check SPF, DKIM and DMARC pass and the Unsubscribe button appears on optional mail.
