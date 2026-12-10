import type { LegalSection } from './LegalPage';
import { CONTACT_EMAIL } from './site';
import { COLLECT, FACES, KEEP, SHARE } from './legal-privacy-detail';

/**
 * DRAFT privacy policy, pending review by a lawyer. Plain language that
 * describes what Cue does today; periods follow docs/legal/DATA_RETENTION.md
 * and the consent lines quote backend/src/utils/recordingConsent.ts and
 * frontend/components/studio/meeting/MeetingNotice.tsx word for word, so
 * change them together.
 */

const Mail = () => <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export const PRIVACY_SUMMARY = (
  <>
    <p>
      Your recordings are yours. We store them to run Cue for you, our tools work on them only to do the jobs you ask for,
      we never sell your data, and we do not use advertising trackers or analytics cookies. We count which steps creators reach, by account id only, to improve Cue, and you can switch that off in Settings. Everyone who is recorded agrees first, and
      everyone in a transcribed meeting is told and can switch it off for themselves. You can download your data or delete your account at any time.
    </p>
    <p><strong>DRAFT, needs legal review.</strong> The retention periods and companies below are taken from how Cue works today.</p>
  </>
);

const ROLES = (
  <>
    <p>For your own account, Cue decides how your information is used and is responsible for it.</p>
    <p>When you host a session, a meeting, a webinar or a review, the information about your guests, attendees and reviewers (their recordings, transcript lines, registrations, comments, poll answers) is held by Cue for you. You decide what happens to it, and Cue handles it on your behalf. If you are a guest, attendee or reviewer, the host is your first contact for that information; we will help at <Mail />.</p>
    <p>In a team workspace, the team owns the work made in it. If you leave or delete your account, what you made there stays with the team.</p>
    <p><em>DRAFT: the controller and processor split, and a data processing agreement for business customers, are open questions for legal review.</em></p>
  </>
);

const USE = (
  <ul>
    <li>To run the studio: record, upload, store, play back and stream your sessions, and keep a backup copy of a take on paid plans.</li>
    <li>To do the jobs you ask for: transcribe, translate, find moments, cut and frame clips, pick thumbnails, make quote cards, write titles and chapters.</li>
    <li>To run meetings, webinars, podcasts and team features: transcripts, registrations, reminders, attendance certificates, download counts, comments, approvals and the activity log.</li>
    <li>To stream or post to the platforms you connect, only when you ask.</li>
    <li>To show your getting-started checklist, apply plan limits, keep accounts secure, prevent abuse, answer support chats and fix problems.</li>
    <li>To send account and service emails, such as verification, invitations, reminders and the notifications you choose.</li>
  </ul>
);

const BASES = (
  <>
    <p>DRAFT, for people in the EU, UK and similar places. We rely on:</p>
    <ul>
      <li><strong>Providing the service you signed up for</strong>, for your account, recordings and the features you use.</li>
      <li><strong>Legitimate interests</strong>, for security, abuse prevention, support, logs, recording consent records, podcast download counting and team activity logs, balanced against your rights.</li>
      <li><strong>Consent</strong>, for webinar emails you agree to when you register, and a guest tile photo you choose to add.</li>
      <li><strong>Legal obligations</strong>, such as answering a data request or a lawful order.</li>
    </ul>
  </>
);

const AI = (
  <>
    <p>Transcription runs on Cue&apos;s own servers. Translation uses Google Translate when you ask for it. AI writing (titles, descriptions, chapters) uses Anthropic&apos;s Claude API, but only once it is switched on for Cue; until then nothing is sent to Anthropic. We do not sell your recordings and we do not use them to train AI models.</p>
    <p>Background blur, background images and green screen run in your own browser, with models and code served by Cue itself. No camera picture, and no request for a model, goes to Google or any other outside company.</p>
    <p>If we add another outside AI provider, we will list it here before your recordings are sent to it.</p>
  </>
);

const CONSENT = (
  <>
    <p><strong>Recordings.</strong> Before anyone is recorded in a Cue session they see: &ldquo;This show is recorded. By joining the stage you agree to be recorded and to the host&apos;s use of the recording,&rdquo; with the host&apos;s name and a link to the host&apos;s own terms if they have any. Joining the stage is their agreement, and Cue keeps a record of it for the host. A recording does not start while someone on stage has not agreed. Hosts agree by starting the recording in their own session. Producers are not seen or recorded.</p>
    <p><strong>Meetings.</strong> Meetings are not recorded. The join page, the green room and the meeting itself say &ldquo;Transcribing this meeting — no audio or video is saved&rdquo;, and anyone can choose &ldquo;Don&apos;t transcribe me&rdquo; at any time. The host can pause the transcript for everyone.</p>
    <p>The host decides what happens to the recording or transcript and is responsible for using it lawfully, including any consent their local law requires. Guests who want something changed or removed should ask the host; we will help where we can at <Mail />.</p>
  </>
);

const RIGHTS = (
  <ul>
    <li><strong>Download your data:</strong> Settings, Privacy &amp; data, Download my data gives one file with everything your account holds: your profile, shows, recordings, transcripts, sessions and the people in them, chat, clips, edits, exports, quote cards, podcasts, library files, looks and presets, polls, whiteboards, comments, approvals, activity, team memberships, support chats, usage, webinar registrations, meeting transcripts, your connected tools (never their access keys) with what the meeting agent did for you, and the recording agreements you gave and received. Stored files come as download links that work for 7 days. If a very large account does not fit in one file, the file says what was left out; ask us at <Mail /> and we will send it.</li>
    <li><strong>Delete your account:</strong> Settings, Privacy &amp; data removes the account and what it owns. If you were a guest in someone else&apos;s session, the host keeps their recording and a record that you agreed, with your name removed from that record. Work you made in a team stays with the team.</li>
    <li><strong>Take everything with you:</strong> Settings, Privacy &amp; data, Download all my content makes zip files of every recording&apos;s original tracks and mixed file, transcripts, exported edits, clips with captions, show notes and posts, with a list of every file. We email you when it is ready; the files can be downloaded for 7 days.</li>
    <li>Download or delete any recording, clip or show, and disconnect any platform at any time. Webinar emails stop with the link in any of them.</li>
    <li>Ask us to correct your data, or for anything else about it, at <Mail />.</li>
    <li>Depending on where you live, you may have further rights, such as objecting to some processing or complaining to your data protection authority.</li>
  </ul>
);

export const PRIVACY: readonly LegalSection[] = [
  { id: 'who', title: 'Who we are', body: <p>Cue is a recording, streaming and publishing studio for creators. This DRAFT policy explains what information Cue handles, why, and the choices you have. It needs legal review. Questions go to <Mail />.</p> },
  { id: 'collect', title: 'What we collect', body: COLLECT },
  { id: 'use', title: 'How we use it', body: USE },
  { id: 'bases', title: 'Legal bases', body: BASES },
  { id: 'roles', title: 'Hosts, guests and teams', body: ROLES },
  { id: 'ai', title: 'AI and your recordings', body: AI },
  { id: 'faces', title: 'Faces in your videos', body: FACES },
  { id: 'consent', title: 'Recording and transcription consent', body: CONSENT },
  { id: 'share', title: 'Companies we work with', body: SHARE },
  { id: 'transfers', title: 'Where data is stored', body: <p>DRAFT: the regions where Cue stores data are not chosen yet. If data leaves your country, we will use the safeguards the law requires (such as standard contractual clauses) and say so here.</p> },
  { id: 'keep', title: 'How long we keep it', body: KEEP },
  { id: 'rights', title: 'Your choices and rights', body: RIGHTS },
  { id: 'security', title: 'Security', body: <p>Connections to Cue are encrypted, sign-in uses secure, HTTP-only cookies, stream keys are encrypted, links for phones, reviews and watch pages are stored only as scrambled codes, and access to recordings is limited to your account, your team and the people you invite. No online service can promise perfect security, so tell us at <Mail /> if you see anything wrong.</p> },
  { id: 'children', title: 'Children', body: <p>Cue is not for children under 13, or under the minimum age where you live (16 in some countries). We do not knowingly collect their information. Hosts who record a child need the consent of a parent or guardian. DRAFT: age rules are an open question for legal review.</p> },
  { id: 'changes', title: 'Changes to this policy', body: <p>If we change this policy in a way that matters, we will tell you by email or in the app before the change takes effect.</p> },
];
