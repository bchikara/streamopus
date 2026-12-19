/**
 * DRAFT legal text, pending review by a lawyer. The long lists of the privacy
 * policy: what Cue collects, the sub-processors, how long things are kept and
 * how faces in videos are handled. Periods follow docs/legal/DATA_RETENTION.md
 * (change both together); questions for the lawyer are in
 * docs/legal/OPEN_QUESTIONS.md.
 */

export const COLLECT = (
  <ul>
    <li><strong>Account details:</strong> your name, email address and password (stored only as a one-way hash). If you sign in with Google we receive your name, email and profile picture from Google. Optional: a profile photo, a bio and social links.</li>
    <li><strong>Getting started answers:</strong> what you plan to make and whether you record alone or with guests, if you answer, and the dates you first recorded, had a guest join, exported and went live. We use them to show your getting-started checklist. They are not sent to any analytics company.</li>
    <li><strong>Guests without an account:</strong> a guest who joins through a link gives only a name. Cue makes a name-only guest account so they can rejoin. They may add a photo for their video tile, which is removed after a day.</li>
    <li><strong>Recordings:</strong> the audio, video and screen tracks recorded of you and your guests, files you upload (from your computer, from your phone through a short-lived link, or from a web link you give us), and what Cue makes from them: transcripts, translations, chapters, clips, quote cards, edits, exports, thumbnails, titles and descriptions.</li>
    <li><strong>Backup copy:</strong> on paid plans, Cue&apos;s servers also record a lower-quality copy of each person on stage during a take, in case their own recording does not arrive. It is deleted a week after their own recording arrives.</li>
    <li><strong>Sessions:</strong> titles, schedules, the email addresses you invite, who joined and in which role, the browser and devices they used, studio chat, markers, polls and questions (with the names of people who voted or asked), the whiteboard (with who drew what), and each person&apos;s camera and mic check (camera on, mic on, headphones, upload speed).</li>
    <li><strong>Live streams:</strong> where a stream went (the platform and its server name), and how it went (reconnects, failures, the worst moments). Not your stream keys, which are stored encrypted.</li>
    <li><strong>Meetings:</strong> when the host turns on notes, a text transcript of what each person said, with their name and the time. The sound of the microphone is used to write the text and then deleted. Audio and video are saved only if the host records the meeting, and everyone in it is told when recording starts and stops.</li>
    <li><strong>Webinar registrations:</strong> when you register for a host&apos;s event, your name, email, answers to the host&apos;s questions, your time zone, when you agreed to the event emails, and how long you watched live or on the replay (to decide whether you attended). If you attended and the host gives certificates, a certificate with your name, the event, the date and the minutes watched.</li>
    <li><strong>Podcasts you host:</strong> the show details, episodes and the owner email, which is published in the podcast feed so Apple and Spotify can verify you. For listeners we keep only a scrambled code made from their IP address and app (never the address itself) for 30 days, to count each download once.</li>
    <li><strong>Teams:</strong> workspaces you create or join, members and their roles, invitations (the invited email), a log of who did what in the workspace, review comments, review links and approvals. Someone reviewing through a link without an account gives only a name, stored on their comments.</li>
    <li><strong>Your library:</strong> pictures, videos, sounds, slides, backgrounds and colour looks you upload, with their names and tags, and your speaker notes.</li>
    <li><strong>Recording consent:</strong> when someone agrees to be recorded, the session, the exact words they saw, the time, the takes they were in, and the country our network provider reports. Never the IP address.</li>
    <li><strong>Support chats:</strong> your messages, a reply address, and the device details you choose to attach (browser, system, screen, language and the result of the camera and mic check).</li>
    <li><strong>Notifications</strong> Cue shows you and your email choices for them.</li>
    <li><strong>Usage:</strong> storage, streaming and AI writing used, so plan limits work. For AI writing we record the tokens and estimated cost of each request, not a copy of your text.</li>
    <li><strong>Connected accounts:</strong> when you connect a platform such as YouTube, the access it grants so Cue can stream or post for you.</li>
    <li><strong>Connected tools:</strong> when you connect a work tool such as Linear or Slack for the meeting agent, the access it grants (kept encrypted), your name and team there or the Slack channel you picked, and a log of what the agent did for you: what you approved, where it went and whether it worked.</li>
    <li><strong>Technical data:</strong> server logs (such as IP address and browser type) and, when error reporting is on, error reports with your user id only. Cue sets no analytics or advertising cookies and loads no tracking scripts.</li>
    <li><strong>Product usage</strong> (only when product analytics is switched on for Cue): which steps you reach, such as signing up, making a show, starting and finishing a recording, exporting, making a clip, publishing a post, going live, inviting a guest, a guest joining, changing plan and opening the app, with the time, your account id, and numbers or fixed choices such as the length in minutes or the platform. Never your name, email, IP address, titles, transcripts or links. Sent from Cue&apos;s servers, not your browser. Switch it off in Settings &gt; Privacy &amp; data (&ldquo;Share product usage&rdquo;); a browser sending Global Privacy Control is not counted. Kept up to 12 months.</li>
  </ul>
);

export const FACES = (
  <>
    <p>Some editing tools look at where people are in the picture. Cue does <strong>not</strong> recognise or identify anyone, does not compare faces between videos, and does not keep pictures of faces.</p>
    <ul>
      <li><strong>Auto-frame faces and Keep in frame</strong> (vertical clips and the editor): a face detector finds where faces are in a few frames a second and keeps only the position and size of each box, so the crop can follow the person. These positions stay with the clip or recording and are deleted with it.</li>
      <li><strong>Thumbnails</strong> prefer frames with skin-coloured areas near the top of the picture. This is a colour count, not a face detector, and nothing about faces is stored.</li>
      <li><strong>Clip suggestions</strong> use moments of laughter, loudness and movement, and how many people are in view (a count only).</li>
    </ul>
    <p>All of this runs on Cue&apos;s own servers. No outside company receives these frames.</p>
    <p className="text-[#4A4E55]"><em>Note for legal review: whether face position detection counts as biometric data under Illinois BIPA, Texas CUBI, Washington&apos;s biometric law or GDPR Article 9 is an open question (docs/legal/OPEN_QUESTIONS.md, item 1).</em></p>
  </>
);

export interface SubProcessor { name: string; does: string; data: string; when: string }

/** DRAFT sub-processor list. "Conditional" rows apply only when the feature or setting is switched on. */
export const SUB_PROCESSORS: readonly SubProcessor[] = [
  { name: 'LiveKit', does: 'Carries live audio and video between people in the studio, sends streams to platforms, records the server backup copy', data: 'Live audio and video, display names', when: 'Always' },
  { name: 'Google (Gmail / SMTP)', does: 'Delivers Cue emails: sign-in, invitations, reminders, webinar and certificate emails, notifications', data: 'Email address, name, email content', when: 'Always' },
  { name: 'Cloudflare (R2)', does: 'Stores recordings, uploads, exports, photos and podcast files', data: 'Everything stored as a file', when: 'Always' },
  { name: 'Database host (MongoDB), to be chosen', does: 'Stores account, session and project data', data: 'All account and project data', when: 'Always (provider and region to be confirmed)' },
  { name: 'Cache and queue host (Redis), to be chosen', does: 'Short-lived studio state, job queues, rate limits', data: 'Live session state, names in polls and whiteboards for up to 2 days', when: 'Always (provider and region to be confirmed)' },
  { name: 'Hosting provider, to be chosen', does: 'Runs Cue servers and keeps server logs', data: 'All data in transit, server logs', when: 'Always (provider and region to be confirmed)' },
  { name: 'Transcription (faster-whisper)', does: 'Turns speech into text', data: 'Recording and meeting audio', when: 'Runs on Cue’s own servers: not an outside company' },
  { name: 'Google Translate', does: 'Translates transcripts', data: 'Transcript text', when: 'Conditional: only when you ask for a translation' },
  { name: 'Anthropic (Claude API)', does: 'Writes titles, descriptions and chapters', data: 'Transcript text', when: 'Conditional: only once AI writing is switched on for Cue, and only when you ask' },
  { name: 'PostHog (EU cloud), or self-hosted', does: 'Product analytics: counts which steps creators reach', data: 'Account id, event name and time, numbers and fixed choices (no name, email, IP address or content)', when: 'Conditional: only when product analytics is switched on for Cue, and not for accounts that switched off Share product usage' },
  { name: 'Sentry', does: 'Error reports', data: 'User id and technical error details', when: 'Conditional: only when error reporting is switched on' },
  { name: 'Google Sign-In and Google Fonts', does: 'Sign in with Google; a host’s chosen brand font', data: 'Browser request to Google', when: 'Conditional: only when you use them' },
  { name: 'Payment processor, to be chosen', does: 'Payments', data: 'Billing details', when: 'Conditional: once paid plans launch' },
];

export const SHARE = (
  <>
    <p>We do not sell or rent personal information, and we do not share it for advertising. We share it only with the companies below, which help us run Cue under contracts that limit what they may do with it, with the platforms and tools you connect (they receive what you stream or post, and the issues or meeting recaps you approve: an action item and its owner, or the meeting's summary, decisions and action items), and when the law requires it. Those platforms and tools are yours and work under their own terms; they are not Cue&apos;s sub-processors.</p>
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] border-collapse text-left text-[15px]">
        <thead><tr className="border-b border-black">
          <th className="py-2 pr-3 font-semibold">Company</th><th className="py-2 pr-3 font-semibold">What it does for Cue</th><th className="py-2 pr-3 font-semibold">Data</th><th className="py-2 font-semibold">When</th>
        </tr></thead>
        <tbody>
          {SUB_PROCESSORS.map((s) => (
            <tr key={s.name} className="border-b border-[#E3E5E8] align-top">
              <td className="py-2 pr-3 font-medium">{s.name}</td><td className="py-2 pr-3">{s.does}</td><td className="py-2 pr-3">{s.data}</td><td className="py-2">{s.when}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    <p>DRAFT: the database, cache and hosting providers and their regions are not chosen yet. We will name them here, and tell account holders before adding a new company that receives personal data.</p>
  </>
);

export const KEEP = (
  <>
    <ul>
      <li><strong>Your account, recordings, shows, sessions, library and podcasts:</strong> until you delete them or your account.</li>
      <li><strong>The Trash:</strong> a deleted recording, edit or podcast episode stays in the Library&apos;s Trash for 30 days, so it can be restored, then it is deleted for good. Delete forever removes it sooner. Deleting your account empties the Trash at once.</li>
      <li><strong>Download all my content:</strong> the zip files are deleted 7 days after they are ready.</li>
      <li><strong>Name-only guest accounts:</strong> deleted after 90 days without use, unless they appear in a recording; then as long as that recording.</li>
      <li><strong>A guest&apos;s tile photo:</strong> removed a day after it was added, or sooner when the guest removes it.</li>
      <li><strong>Server backup copy of each person in a take:</strong> deleted 7 days after that person&apos;s own recording has fully arrived. If it was used, it stays with the recording.</li>
      <li><strong>Meetings:</strong> the text transcript, and the recording if the host made one, stay until the host deletes them, the session, or their account. Microphone sound used only for the transcript is deleted as soon as it has been turned into text.</li>
      <li><strong>Connected tools and the meeting agent:</strong> a connection stays until you disconnect it or delete your account; both tell the tool to forget Cue&apos;s access first. What the agent did stays with the meeting it was for, and its log for 400 days. What it created in your tools stays there, under your account.</li>
      <li><strong>Polls, questions and the whiteboard:</strong> with the session, until the host deletes it or their account.</li>
      <li><strong>Webinar registrations:</strong> deleted 30 days after the show by default (the host can choose 1 to 365 days), or kept with the show if the host downloads the list; always deleted with the show or the host&apos;s account. How long you watched is deleted with your registration.</li>
      <li><strong>Attendance certificates:</strong> kept after the registration is deleted, so the certificate check keeps working for you, until the host revokes it, deletes the show or deletes their account.</li>
      <li><strong>Podcast download counting:</strong> the scrambled listener code is deleted after 30 days; only the totals remain.</li>
      <li><strong>Review comments and approvals:</strong> as long as the recording, edit or export they are on. A review link is deleted 30 days after it is turned off or expires.</li>
      <li><strong>Workspace activity log:</strong> 1 year. Invitations: deleted about a month after they expire (they work for 7 days).</li>
      <li><strong>Phone upload links</strong> work for 30 minutes and are deleted a day later; <strong>imports from a web link</strong> are forgotten after 7 days (the recording stays).</li>
      <li><strong>Support chats:</strong> 180 days after the last message, or sooner when you delete your account.</li>
      <li><strong>Notifications:</strong> 90 days. <strong>Download links in a data export:</strong> 7 days.</li>
      <li><strong>Unfinished uploads:</strong> 7 days after the last activity (1 day for parts of a live take).</li>
      <li><strong>Sign-ins:</strong> end after 30 days without use. Password reset links last 1 hour, email verification links 24 hours.</li>
      <li><strong>Recording consent records:</strong> as long as the host&apos;s account, because they are the host&apos;s record for the recordings they own. If the guest deletes their account, the record stays without their name.</li>
      <li><strong>Backups:</strong> 30 days, then they are deleted, including anything you deleted before.</li>
    </ul>
    <p>When you delete something it is removed from Cue and its storage straight away; it disappears from backups within 30 days.</p>
  </>
);
