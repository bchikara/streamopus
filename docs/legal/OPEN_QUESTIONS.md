# Open legal questions for Cue

**DRAFT, for the owner's lawyer. Not legal advice.** Written 2026-11-27 from the code and the draft policies (`frontend/components/tape/legal-privacy.tsx`, `legal-privacy-detail.tsx`, `legal-content.tsx`) and `docs/legal/DATA_RETENTION.md`. Each item says what Cue does today, the owner's decision where one exists, and the question.

Owner decisions already made (please confirm or push back): the host consents by starting a take in their own session; consent records are kept as long as the host's account and anonymised when the guest deletes their account; name-only guests are deleted after 90 days unused unless they appear in a recording; the policy names Gmail and LiveKit as processors; every legal text stays marked DRAFT until you sign off.

## 1. Face position detection: biometric data?

**Today:** Auto-frame faces (vertical clips) and Keep in frame (editor) run a face detector (OpenCV YuNet) on a few frames a second, on Cue's own servers, and store only box positions and sizes with the clip or recording (`backend/src/services/clipAutoFrame/`, `services/footage/subject.ts`, `models/FootageJob.ts`). No face images, no embeddings or templates, nothing compared across videos, no identification. Thumbnails use a skin-colour pixel count, not a detector. Clip suggestions count how many people are in view.

**Questions:** Does detecting face *positions* (no geometry template, no identity) count as a "biometric identifier" or "biometric information" under Illinois BIPA, Texas CUBI (Bus. & Com. Code 503.001), Washington RCW 19.375 (and the My Health My Data Act), or "biometric data ... for the purpose of uniquely identifying" under GDPR Art. 9? If any could apply, do we need written notice and release (BIPA 15(b)), a public retention schedule (15(a)), or an opt-out per guest? Is the wording in the "Faces in your videos" section accurate and enough?

## 2. Meeting transcription consent

**Today:** Meetings are not recorded; each browser sends its mic in 8-second windows to Cue's local transcription and the audio is deleted as soon as it is text. Notice on the join page, in the green room, an arrival card and a lasting chip ("Transcribing this meeting — no audio or video is saved"); per-person "Don't transcribe me"; host pause. **No recorded agreement** is made (unlike recordings).

**Questions:** Is notice plus opt-out enough in all-party consent US states (California, Florida, Illinois, Maryland, Massachusetts, Montana, New Hampshire, Pennsylvania, Washington, and others) when the audio is processed briefly but only text is kept? In the EU/UK, Germany (StGB 201) and Canada? Should joining a meeting require an explicit "I agree" (like the recording consent) and a stored record? Who is responsible when people are in different places: the host (Terms make them responsible) or Cue too?

## 3. Guests in a host's recording and transcript

**Today:** A guest's tracks, transcript lines and meeting lines stay with the host when the guest deletes their account. The consent record stays, anonymised. Quote cards can show a guest's name and profile photo inside the host's image.

**Questions:** Is the host the controller for guest data in recordings, with Cue as processor? Is "ask the host" an acceptable answer to a guest's erasure or access request, or must Cue act directly? Is embedding a guest's profile photo in a host's quote card covered by the recording consent, or does it need its own permission?

## 4. Certificates kept after registrants are purged

**Today:** Registrants are deleted N days after the show (default 30), but certificates (attendee name, event, date, minutes; no email) stay so the public check at `/certificate/<code>` keeps working, until the host revokes it, deletes the session or deletes their account. Anyone with the code can see the name.

**Questions:** What lawful basis covers keeping the name past the registrant purge (attendee's interest, host's legitimate interest, CPE/CLE accreditation rules)? Should the attendee be able to delete their own certificate? Is a public verification page with a name acceptable without a separate consent? The registration consent wording does not mention watch-time tracking or certificates (`services/webinarService.ts CONSENT_TEXT`): should it?

## 5. Reviewer names

**Today:** People reviewing through a link without an account type any name; it is stored on their comments, in approvals and in the workspace activity log (kept 1 year), with a hash of a random browser key. No email, no IP.

**Questions:** Is the host the controller here too? Is a notice needed on the review page (none today beyond the link)? Is one year for the activity log reasonable, given it keeps a reviewer's typed name after their comments are deleted?

## 6. Minors

**Today:** The policy says Cue is not for children under 13 (or the local minimum). Nothing in the product checks age. Hosts can invite anyone as a guest or attendee, and guests need no account.

**Questions:** Does COPPA apply because guests need no account and could be children (actual knowledge standard)? What age wording for the EU (Art. 8: 13 to 16 by country) and UK Children's Code? Should the green room or webinar registration ask for a parent's consent or an age statement? Is "hosts who record a child need a parent's consent" in the policy and terms right?

## 7. DPA template for business customers

**Today:** No DPA exists. The Terms say business customers can ask for one ("template being prepared"). Sub-processor list is a draft in the privacy policy, with the database, cache and hosting providers not chosen yet.

**Questions:** Please supply or approve a DPA template (Art. 28 terms, SCCs/UK IDTA for transfers, sub-processor notice period, breach notice timing, audit rights). Does Cue need a separate processor-side record of processing (Art. 30(2))?

## 8. Onboarding answers and activation dates

**Today:** First-run answers and the dates of first take, guest, export and live are stored on the account (`services/onboarding/activation.ts`). Since 2026-11-30 the code can also send product-analytics events (docs/ANALYTICS.md) to PostHog (EU cloud by default), off until `ANALYTICS_KEY` is set: server side only, no cookies or browser storage, the account id as the only identifier, properties limited to numbers, yes/no and fixed words; on by default with an opt-out in Settings > Privacy & data ("Share product usage"); Global Privacy Control honoured for browser-sent events; guests never counted.

**Questions:** Is legitimate interest enough for keeping activation dates? Is legitimate interest with an opt-out enough for the server-side product-analytics events, or must it be opt-in (consent) for EU/UK users? We assume no cookie banner is needed because nothing is stored on the device (ePrivacy Art. 5(3)); please confirm. Is PostHog EU cloud acceptable as a sub-processor with its DPA, and is 12 months retention right?

## 9. Data residency

**Today:** Regions are not chosen. R2 is global by default; LiveKit, Gmail, Google Translate and (when enabled) Anthropic are US-based companies.

**Questions:** Do we need EU data residency for EU customers at launch, or are SCCs and the EU-US Data Privacy Framework enough? Is Google Translate through the unofficial endpoint (`translation-service`, deep_translator) acceptable as a processor at all, or must we switch to the paid Cloud Translation API with a DPA first?

## 10. Recording consent wording in the green room

**Today:** "This show is recorded. By joining the stage you agree to be recorded and to *host*'s use of the recording." plus the host's own terms link if set (`backend/src/utils/recordingConsent.ts`). Pressing Join is the agreement and is recorded (text, version, time, takes, CDN country; no IP). The server also records a backup copy (LiveKit egress) of each person on stage on paid plans, and the recording may be used for AI clips, quote cards and auto-framing.

**Questions:** Is "the host's use of the recording" specific enough under GDPR (informed, specific) and US two-party consent laws, given the backup copy, AI processing and publishing? Should the line link to Cue's privacy policy as well as the host's terms? Is pressing Join an unambiguous act, or should there be a checkbox? Is the host's own consent (implied by pressing Record) sufficient?

## 12. Workspace meeting rules: who answers for consent, and what the defaults should be

**Today (branch `mtg-admin-privacy`):** a workspace's owners and admins set meeting rules (Settings > Meetings): transcription for every meeting, only meetings hosted by owners and admins, or off; people outside the workspace transcribed or not; the assistant for anyone, host only or off; meeting memory; AI writing (sending meeting text to the AI provider); Linear, Slack and autopilot; share by link; and retention (until deleted, 30, 90, 180, 365 or 730 days, a shorter period deleting older meetings at once). The server enforces each one. Defaults keep what Cue did before (everything on, kept until deleted). Everyone is told what is on when they arrive; per person: "Don't transcribe me" and "Don't remember what I say". Each change is audited for 400 days. The card says "Meeting content is not used to train AI models".

**Questions:**
- **All-party consent jurisdictions** (California, Florida, Illinois, Maryland, Massachusetts, Montana, New Hampshire, Pennsylvania, Washington and others; Germany StGB 201; Canada): with notice plus per-person opt-out and no recorded agreement (item 2), should a workspace be able to require an explicit "I agree" before anyone is transcribed, or should Cue require it everywhere? Should "people outside this workspace: not transcribed" be the default for business plans?
- Who is responsible for consent when the workspace allows transcription: the workspace (as controller, Cue as processor), the host who started the meeting, or both? Should the Terms say so for workspace owners and admins?
- Is "Meeting content is not used to train AI models" a statement Cue can make given the AI provider's terms (Anthropic's commercial terms; the owner should confirm the account's data-use settings and DPA)? Should it name the provider?
- Defaults: Claude Meetings ships on by default for Team and off until an admin enables it for Enterprise. Should Cue's business plans start with transcription, the assistant or AI writing off? Should there be a default retention (for example 365 days) instead of "until deleted"?
- Turning memory off keeps what people already kept until they forget it (changes apply from then on). Is that acceptable, or should an admin be able to delete everyone's memory from the workspace's meetings?
- Notes written from the transcript still include what a person said after they chose "Don't remember what I say" (only their facts and their lines in memory are left out). Is that enough, or should notes leave them out too?
- Admins of a workspace can read every meeting held in it (services/meetingReaders.ts). Should the arrival card say so?

## 13. Commenters' data in the Engager (comment inbox)

**Today:** When a creator allows it (an extra Google permission, youtube.force-ssl), Cue reads the comments on the videos the creator published from Cue every 15 minutes and keeps, per comment, the commenter's public handle and channel id, the text, the time and the post (`backend/src/models/EngageComment.ts`). Comments on other videos of the channel are skipped. Rows are deleted 30 days after the comment was written (`ENGAGE_KEEP_DAYS`, set to 30 to stay inside YouTube's 30-day rule for stored API data), at once when the account is disconnected or its connector deletes their Cue account, and are left out of backups. Cue sorts each comment by keyword rules (question, praise, spam, abuse, negative, sensitive), hides likely spam in Cue only, and flags abuse to the workspace's owner and admins. With AI writing on, the comment text, post title and description and a few of the creator's own past replies go to Anthropic to draft a reply. A person approves each reply; optional autopilot (off by default, per account, at most 50 a day) answers only comments the rules and the model both read as praise. Cue never contacts commenters other than the public reply. Commenters do not get the account export (they are not Cue users).

**Questions:** Is the creator's legitimate interest (answering comments on their own posts) a sound basis for Cue processing commenters' data as the creator's processor, or is Cue a controller for the sorting? Is 30 days right, and must deletion follow a comment being deleted on YouTube (we do not re-check old comments)? Does keyword classification (including "sensitive", which can reveal health or grief) amount to special-category processing under GDPR Art. 9 even though only a label is stored? Does sending comments to Anthropic need to be named in the privacy policy as a sub-processor use for this purpose specifically? Does YouTube's API Services policy on storing API data (refresh or delete within 30 days) apply to comments read with the channel owner's authorisation, and is 30 days enough to comply? Are autopilot replies posted in the creator's name acceptable without a visible "sent automatically" marker?

## 14. AI avatars: biometric data of the account owner

**Today (built, off until the owner sets `AVATAR_PROVIDER` and a key):** An account owner can make an AI avatar of themselves from a clip they recorded or uploaded in Cue (`backend/src/services/aiAvatar/`). Before anything is sent, they read a statement, tick "I agree" and type their full name; Cue stores the statement, version, signature, time and which take/track/file (`models/AiAvatar.ts`). Cue only accepts a camera track the same account recorded or uploaded, in a show it owns (not a guest's track, not a teammate's upload), but cannot verify the face is theirs. The clip goes to the hosted provider (recommended: Tavus, USA), which trains a face and voice model, and itself requires the person to say a consent statement on camera. Every video is labelled "AI-generated" in the Library and in the file's metadata. Deleting the avatar or the account hard-deletes the model at the provider first.

**Questions:**
- Is the provider's face and voice model a "biometric identifier" (BIPA 740 ILCS 14/10: "scan of face geometry", "voiceprint") and "biometric data ... for the purpose of uniquely identifying" (GDPR Art. 9)? We assume yes and treat it that way.
- BIPA 15(b): is our written statement + typed name + checkbox a valid "written release" for Illinois residents? Does BIPA 15(a) require a public retention schedule with a destruction deadline (we keep the model until the person deletes it; BIPA's outer limit is 3 years after the last interaction): do we need an automatic deletion after N years of no use?
- GDPR Art. 9(2)(a): is the in-product consent explicit enough, and is a DPIA needed (Art. 35) before launch? Texas CUBI and Washington RCW 19.375: anything extra?
- Who is controller for the model at Tavus: Cue (processor Tavus) or the person? Does Tavus's own consent recording change that?
- Likeness of other people: the product refuses others' tracks, but a person could upload someone else's video as their own. Is the attestation plus the provider's spoken-statement check enough, and what should the takedown process be?
- Disclosure: EU AI Act Art. 50(4) (deepfake disclosure, from 2 Aug 2026) and California's AI Transparency Act: is a label in the file's metadata plus the Library label enough, or must the video itself carry a visible mark (watermark/burned-in label, C2PA manifest) when published?
- **Decided (2026-12-01, tracker `ai-disclosure`): disclosure on publish is now ON by default and cannot be turned off** for any video made with an AI avatar, and for any export or clip made from one (through the edit's sources). Every way of publishing applies it: the composer, editing a post, the Publisher's drafts and autopilot, and the path the public API's `POST /v1/posts` uses. Platforms with an API field get it set: YouTube `status.containsSyntheticMedia`, TikTok `post_info.is_aigc` (direct posts), Instagram `is_ai_generated`, Facebook Reels `is_ai_generated`, X `made_with_ai`. LinkedIn and Facebook feed videos have no field, so the words end with "Made with an AI avatar". The person may reword that line but not remove it. A TikTok inbox draft cannot be labelled through the API, so the composer tells the person to turn on "AI-generated content" in TikTok. Research and sources are in `docs/AI_AVATARS.md`, "Disclosure when publishing". Still open for counsel: (a) is the caption line enough on LinkedIn, or must the file carry a C2PA manifest, which LinkedIn reads and labels? (b) The TikTok inbox draft relies on the creator's own action. Should Cue block inbox drafts for AI videos and allow direct posts only? (c) Is a person who wants the label turned off (for example, an obviously stylised video) ever entitled to that under Art. 50(4)'s "evidently artistic, creative, satirical" carve-out?
- Is a stock presenter's video, voiced with Cue's AI voice, also a deepfake under Art. 50 (it shows no real identifiable person)?

## 15. Creators selling tickets (marketplace facilitator, refunds, creator terms)

**Today:** Creators connect their own Stripe account (Stripe Connect, Accounts v2, full Stripe Dashboard, Stripe carries fees and negative balances) and sell webinar seats and replays as direct charges: the charge is made on the creator's account, the buyer's receipt names the creator, and Cue takes an application fee (`TICKET_FEE_PERCENT`, default 5%). Cue does not turn on Stripe Tax for these sales. Cue hosts the registration page and the checkout link and controls access to the watch page (the link only works after payment and stops after a refund or chargeback). Refund rules are text the creator picks (ask the host / full refund until the start / no refunds unless cancelled); Cue does not enforce them. A host refund returns Cue's fee (`refund_application_fee=true`). Cue stores ids, amounts and states only (`docs/legal/DATA_RETENTION.md`).

**Questions:**
- **Marketplace facilitator (US):** state definitions differ. Streamlined Sales Tax requires the marketplace to collect payment directly or through contracts with third parties (https://streamlinedsalestax.org/for-businesses/marketplace-facilitator); Washington's test does not require processing payments and covers digital products (https://dor.wa.gov/taxes-rates/retail-sales-tax/marketplace-fairness-leveling-playing-field/marketplace-facilitators); Stripe notes listing, setting price or processing payment can each be enough (https://stripe.com/resources/more/marketplace-facilitators). Cue lists the event, hosts checkout through Stripe and takes a fee. Is Cue a marketplace facilitator for paid webinar access or replays in any state where it has nexus, and must it collect and remit tax on creators' sales there?
- **EU VAT deemed supplier (Art. 9a, Reg. 282/2011):** a platform taking part in supplying electronically supplied services is presumed the supplier unless the creator is named on the contract and invoice, and that presumption cannot be rebutted if the platform authorises the charge, authorises delivery, or sets the general terms (https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:02011R0282-20220701). Cue gates delivery of the watch link on payment. Is a live webinar an electronically supplied service (live-streamed events may fall under the place-of-event rules instead), is a replay, and does Cue's access control make it the deemed supplier? If yes, Cue needs VAT OSS registration or must act as merchant of record for EU buyers.
- **Refunds law:** EU consumers have a 14-day withdrawal right for digital content unless they consent to immediate supply and acknowledge losing it (Consumer Rights Directive Art. 16(m)); a dated live event may fall under the leisure-services exception (Art. 16(l)). Must the checkout page carry that consent and acknowledgement? Is "No refunds (unless I cancel)" lawful for replays sold to EU/UK consumers? Must a cancelled event be refunded automatically (Cue offers "Refund everyone", not automatic)?
- **Terms for creators:** we need seller terms covering: the creator is the seller and merchant of record; their tax duties; Stripe's Connected Account Agreement; Cue's fee and that it is returned on refunds; chargebacks are the creator's (Stripe carries unrecovered losses under this setup); prohibited goods; Cue may stop sales. And buyer-facing wording on the register page ("You are buying from <host>").
- **Account deletion:** deleting a Cue account deletes our link to the creator's Stripe account but cannot close it (it is theirs and may hold a balance). Is a notice enough?

## 11. Smaller points

- Support chats (diagnostics, reply address) are kept 180 days and deleted with the account (M2 fixed 2026-11-27). Is 180 days reasonable?
- Staff-only internal notes on a support thread are left out of the person's data export (they still go with the account and after 180 days). Must they be included in a subject access request, and if so, in the automated export or only on request? The support access log (who on the team opened which thread) is kept 1 year: reasonable?
- Podcast listener hashing: salted SHA-256 of IP + user agent, cut to 32 hex characters, kept 30 days. Is this pseudonymous personal data (we assume yes) and is legitimate interest enough?
- Participant rows keep the browser's user agent and the guest's email when known; is a notice in the green room needed?
- The account export does not yet include everything (DATA_RETENTION M5); until fixed the policy offers the rest on request. Is that acceptable for Art. 15/20 within one month?
- Import from Google Drive and Dropbox (added 2026-11-27): Drive uses the Google Picker with the `drive.file` scope only (Cue sees just the files picked); the access token lives on the import row, sealed, until that download ends, and no refresh token is kept. Dropbox uses the Chooser's direct links, no token. OWNER-CONFIRM: does the privacy policy need Google's "Limited Use" statement (Google API Services User Data Policy) and a Dropbox line before these are switched on, and does the Google OAuth consent screen need brand verification for `drive.file` (a non-sensitive scope, so no restricted-scope security assessment is expected)?
