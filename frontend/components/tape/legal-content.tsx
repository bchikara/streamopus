import Link from 'next/link';
import type { LegalSection } from './LegalPage';
import { CONTACT_EMAIL } from './site';

/**
 * Plain-language drafts that describe what Cue actually does today:
 * recordings made in the browser and stored in Cloudflare R2, live calls over
 * LiveKit, transcription on Cue's own services (translation via Google Translate), two sign-in
 * cookies and no advertising or analytics trackers. Pending legal review.
 */

const Mail = () => <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export const PRIVACY_SUMMARY = (
  <p>
    Your recordings are yours. We store them to run Cue for you, our AI works on them only to do the jobs you ask for,
    we never sell your data, and we do not use advertising trackers. You can download or delete your recordings at any time.
  </p>
);

export const PRIVACY: readonly LegalSection[] = [
  { id: 'who', title: 'Who we are', body: <p>Cue is a recording, streaming and publishing studio for creators. This policy explains what information Cue handles, why, and the choices you have. Questions go to <Mail />.</p> },
  {
    id: 'collect', title: 'What we collect', body: (
      <>
        <ul>
          <li><strong>Account details:</strong> your name, email address and password. Passwords are stored only as a one-way hash, never in readable form. If you sign in with Google or GitHub we receive your name, email and profile picture from them.</li>
          <li><strong>Recordings:</strong> the audio, video and screen tracks you and your guests record, plus the transcripts, clips and drafts Cue makes from them.</li>
          <li><strong>Projects and sessions:</strong> titles, schedules, guest invitations and the settings you choose.</li>
          <li><strong>Connected accounts:</strong> when you connect a platform such as YouTube or TikTok, the access it grants so Cue can stream or post for you.</li>
          <li><strong>Technical data:</strong> basic logs such as IP address, browser type and error reports, which we need to keep the service secure and working.</li>
        </ul>
        <p>Guests who join your session through a link are recorded too. You are responsible for telling them they are being recorded, and Cue shows a recording indicator in the studio.</p>
      </>
    ),
  },
  {
    id: 'use', title: 'How we use it', body: (
      <ul>
        <li>To run the studio: record, upload, store and play back your sessions.</li>
        <li>To do the AI jobs you ask for: transcribe, find moments, cut clips, write captions and drafts, translate and generate voiceovers.</li>
        <li>To stream or post to the platforms you connect, only when you approve it or have switched that platform to autopilot.</li>
        <li>To keep accounts secure, prevent abuse and fix problems.</li>
        <li>To send account and service emails, such as verification, invitations and important changes.</li>
      </ul>
    ),
  },
  {
    id: 'ai', title: 'AI and your recordings', body: (
      <>
        <p>Transcription runs on Cue&apos;s own services. When you translate a transcript or make a dubbed track, the text is sent to Google Translate to be translated. We do not sell your recordings, and we do not use them to train AI models that are offered to anyone else.</p>
        <p>If we ever add an outside AI provider for a feature, we will list it below and in this policy before your recordings are sent to it.</p>
      </>
    ),
  },
  {
    id: 'share', title: 'Who we share it with', body: (
      <>
        <p>We do not sell personal information. We share it only with services that help us run Cue, under contracts that limit what they can do with it:</p>
        <ul>
          <li><strong>Cloudflare R2</strong> stores recording files.</li>
          <li><strong>Our database and hosting providers</strong> store account and project data.</li>
          <li><strong>Our email provider</strong> delivers account emails and invitations.</li>
          <li><strong>Platforms you connect</strong> receive the streams and posts you send them.</li>
          <li><strong>Google</strong>: Google Translate translates transcripts and dubbed tracks when you ask for them; Google sign-in and Google fonts only if you use them (see the <a href="/cookies">cookie policy</a>).</li>
          <li><strong>A payment processor</strong> will handle payments once paid plans launch. We will not store full card numbers.</li>
        </ul>
        <p>We may also disclose information when the law requires it.</p>
      </>
    ),
  },
  {
    id: 'keep', title: 'How long we keep it', body: <p>We keep your recordings and projects while your account is open. When you delete a recording it is removed from our storage, and when you close your account we delete your data within 30 days, except where we must keep something longer by law.</p>,
  },
  {
    id: 'rights', title: 'Your choices and rights', body: (
      <ul>
        <li>Download or delete any recording, clip or project from your dashboard.</li>
        <li>Disconnect any platform account at any time.</li>
        <li>Ask us for a copy of your data, to correct it or to delete your account by writing to <Mail />.</li>
        <li>Depending on where you live, you may have further rights, such as objecting to some processing or complaining to your data protection authority.</li>
      </ul>
    ),
  },
  { id: 'security', title: 'Security', body: <p>Connections to Cue are encrypted, sign-in uses secure, HTTP-only cookies, and access to recordings is limited to your account and the people you invite. No online service can promise perfect security, so tell us at <Mail /> if you see anything wrong.</p> },
  { id: 'children', title: 'Children', body: <p>Cue is not for children under 13, or under the minimum age where you live. We do not knowingly collect their information.</p> },
  { id: 'changes', title: 'Changes to this policy', body: <p>If we change this policy in a way that matters, we will tell you by email or in the app before the change takes effect.</p> },
];

export const TERMS_SUMMARY = (
  <p>
    You own what you record. You give Cue permission to store and process it only so we can run the service for you.
    Use Cue lawfully, get your guests&apos; consent, and do not post anything you do not have the rights to.
  </p>
);

export const TERMS: readonly LegalSection[] = [
  { id: 'agreement', title: 'This agreement', body: <p>These terms are an agreement between you and Cue. By creating an account or using Cue you accept them. If you use Cue for an organisation, you confirm you can accept them on its behalf.</p> },
  { id: 'account', title: 'Your account', body: <p>Keep your sign-in details safe and tell us at <Mail /> if you think someone else has used your account. You are responsible for what happens in your account and in the sessions you host.</p> },
  {
    id: 'content', title: 'Your content', body: (
      <>
        <p>You keep all rights to everything you record, upload or create with Cue. You give Cue a limited licence to store, process, transcribe, edit, translate, stream and post your content, only to provide the features you use and only for as long as you use them.</p>
        <p>We do not claim ownership of your content and we do not sell it.</p>
      </>
    ),
  },
  {
    id: 'rules', title: 'Using Cue responsibly', body: (
      <>
        <p>You agree that you will:</p>
        <ul>
          <li>tell your guests they are being recorded and get any consent the law requires;</li>
          <li>only stream or post content you have the rights to, including music and footage;</li>
          <li>not use Cue for anything illegal, harassing, hateful or deceptive;</li>
          <li>follow the rules of every platform you stream or post to through Cue;</li>
          <li>not try to break, overload, reverse engineer or get around the security of the service.</li>
        </ul>
      </>
    ),
  },
  { id: 'ai', title: 'AI features', body: <p>Cue&apos;s AI suggests moments, clips, captions, translations and post drafts. They can be wrong. Review what goes out under your name: nothing posts without your approval unless you switch a platform to autopilot, and you are responsible for what you publish.</p> },
  {
    id: 'plans', title: 'Plans and payment', body: (
      <>
        <p>Cue has a free plan and paid plans, described on the <Link href="/pricing">pricing page</Link>. Paid plans start with a 14-day free trial. Subscriptions renew automatically until you cancel.</p>
        <ul>
          <li>Cancel anytime from your account settings. You keep access until the end of the period you paid for.</li>
          <li>If Cue is not right for you, ask within 30 days of a payment and we will refund it in full.</li>
          <li>Yearly billing costs ten months&apos; price for twelve months.</li>
        </ul>
      </>
    ),
  },
  { id: 'connected', title: 'Connected platforms', body: <p>When you connect YouTube, TikTok, Twitch or another platform, their own terms apply to what you publish there. Platforms can change or limit their services, and Cue cannot control that.</p> },
  { id: 'ending', title: 'Ending the agreement', body: <p>You can close your account at any time. We may suspend or close an account that seriously or repeatedly breaks these terms, and where we can, we will tell you why and give you a chance to download your content first.</p> },
  { id: 'liability', title: 'Responsibility and limits', body: <p>We work hard to keep Cue reliable, but the service is provided as it is, and we cannot promise it will never be interrupted. To the extent the law allows, our total responsibility to you is limited to what you paid Cue in the 12 months before a claim. Nothing in these terms limits rights you have that the law does not allow us to limit.</p> },
  { id: 'changes', title: 'Changes to these terms', body: <p>If we change these terms in a way that matters, we will tell you in advance by email or in the app. Keeping using Cue after that means you accept the new terms.</p> },
];

export const COOKIES_SUMMARY = (
  <p>
    Cue uses two cookies, both to keep you signed in, and keeps your preferences and unfinished uploads in your browser.
    No advertising, no analytics, no trackers. Because everything here is needed for Cue to work, there is no cookie banner to click through.
  </p>
);

export const COOKIES: readonly LegalSection[] = [
  { id: 'what', title: 'What cookies are', body: <p>Cookies are small files a website stores in your browser so it can remember something between pages, such as that you are signed in. Browser storage does the same job for larger things, such as a recording waiting to upload.</p> },
  {
    id: 'ours', title: 'The cookies Cue sets', body: (
      <>
        <ul>
          <li><strong>accessToken:</strong> proves you are signed in. HTTP-only, so scripts on the page cannot read it. The sign-in inside it lasts 15 minutes and is renewed while you use Cue.</li>
          <li><strong>refreshToken:</strong> keeps you signed in without asking for your password. HTTP-only, sent only to the sign-in service, and replaced with a new one each time it is used. Ends after 30 days without use.</li>
        </ul>
        <p>Signing out removes both. Changing your password signs you out on every device.</p>
      </>
    ),
  },
  {
    id: 'storage', title: 'What Cue keeps in your browser', body: (
      <ul>
        <li><strong>Your sign-in</strong>, so the app can talk to Cue&apos;s servers.</li>
        <li><strong>Your settings</strong>: studio sound, camera effect, mirror, teleprompter and editor layout, language.</li>
        <li><strong>The recording you are in</strong>, so a refresh puts you back in the same take.</li>
        <li><strong>Recording parts still uploading.</strong> This is what lets a take survive a dropped connection or a closed tab. They stay on your device and are deleted once they reach Cue.</li>
      </ul>
    ),
  },
  {
    id: 'others', title: 'Other companies', body: (
      <>
        <p>Cue&apos;s pages load nothing from advertisers or analytics companies, and Cue&apos;s own fonts come from Cue&apos;s servers. Two features do reach Google, only when you use them:</p>
        <ul>
          <li><strong>Sign in with Google.</strong> On the sign-in and sign-up pages, Google&apos;s sign-in button is loaded from Google. Google may set its own cookie there, for example to remember that you closed its sign-in prompt. Google&apos;s privacy policy covers that.</li>
          <li><strong>Brand fonts.</strong> If a host picks a Google font for their show&apos;s titles and overlays, the studio loads that font from Google Fonts for the people in the studio.</li>
        </ul>
      </>
    ),
  },
  { id: 'none', title: 'Why there is no cookie banner', body: <p>The law asks for your consent before a site stores things it does not need, such as advertising or analytics cookies. Everything above is needed to sign you in, keep your settings or save your recording, so it does not need a banner. If Cue ever adds anything optional, we will ask first and update this page.</p> },
  { id: 'control', title: 'Your choices', body: <p>You can delete or block cookies and site data in your browser settings. If you block Cue&apos;s cookies you will not be able to sign in, and clearing site data during a take deletes any parts not yet uploaded. You can download or delete everything in your account from Settings. Questions go to <Mail />.</p> },
];
