import Link from 'next/link';
import type { LegalSection } from './LegalPage';
import { CONTACT_EMAIL } from './site';

/**
 * DRAFT legal text, pending review by a lawyer: terms and cookie policy. The
 * privacy policy lives in legal-privacy.tsx (re-exported here so the pages keep
 * one import). Retention periods follow docs/legal/DATA_RETENTION.md; open
 * points for the lawyer are in docs/legal/OPEN_QUESTIONS.md.
 */

export { PRIVACY, PRIVACY_SUMMARY } from './legal-privacy';

const Mail = () => <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>;

export const TERMS_SUMMARY = (
  <p>
    You own what you record. You give Cue permission to store and process it only so we can run the service for you.
    Use Cue lawfully, get your guests&apos; consent, and do not post anything you do not have the rights to.
    <strong> DRAFT, needs legal review.</strong>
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
          <li>tell your guests they are being recorded and get any consent the law requires, including for meeting transcripts where everyone in the conversation must agree;</li>
          <li>get the consent of a parent or guardian before recording or transcribing a child;</li>
          <li>only invite, register or email people for a real reason connected to your show, and use the information they give you (registrations, poll answers, comments) only for that show;</li>
          <li>only stream or post content you have the rights to, including music and footage;</li>
          <li>not use Cue for anything illegal, harassing, hateful or deceptive;</li>
          <li>follow the rules of every platform you stream or post to through Cue;</li>
          <li>not try to break, overload, reverse engineer or get around the security of the service.</li>
        </ul>
      </>
    ),
  },
  {
    id: 'hosting', title: 'Hosting guests, meetings, webinars and podcasts', body: (
      <>
        <p>When you host, you are responsible for the people you bring in and what you do with what Cue keeps for you:</p>
        <ul>
          <li><strong>Recordings and meetings:</strong> Cue shows the recording line and the transcription notice described in the <a href="/privacy#consent">privacy policy</a>, but you decide whether that is enough where you and your guests are, and you answer guests who ask about their recording or transcript.</li>
          <li><strong>Webinars:</strong> you choose the registration questions, how long registrations are kept, and whether to give attendance certificates. Certificates show the attendee&apos;s name and the minutes Cue counted; check them before you send them. A certificate stays checkable after registrations are deleted until you revoke it.</li>
          <li><strong>Podcasts:</strong> your podcast feed is public, including the owner email in it.</li>
          <li><strong>Review links and phone upload links:</strong> anyone with the link can use it until it expires or you turn it off, so share them only with people you trust.</li>
          <li><strong>Imports from a link:</strong> only import files you have the right to use.</li>
        </ul>
      </>
    ),
  },
  { id: 'teams', title: 'Teams', body: <p>A team workspace belongs to its owner. Work made in it stays with the team when a member leaves or deletes their account, and passes to the longest-standing member, admins first, if the owner deletes theirs. Owners and admins can see the activity log of who did what in the workspace, kept for one year. If you use Cue for a business that needs a data processing agreement, ask us at <Mail /> (DRAFT: template being prepared).</p> },
  { id: 'ai', title: 'AI features', body: <p>Cue suggests moments, clips, framing, thumbnails, quote cards, captions, translations and, once AI writing is switched on, titles and descriptions. They can be wrong. Review what goes out under your name: nothing posts without your approval unless you switch a platform to autopilot, and you are responsible for what you publish.</p> },
  {
    id: 'plans', title: 'Plans and payment', body: (
      <>
        <p>Every new account starts with a free trial of the whole product, with no card needed; after it, Cue has paid plans, described on the <Link href="/pricing">pricing page</Link>. An account that has not chosen a plan when its trial ends becomes read-only: you can still sign in, watch and download everything, and your files are kept for at least 90 days, but recording, going live, exporting and publishing wait until you choose a plan. Joining someone else's show as a guest never needs an account or a plan. Subscriptions renew automatically until you cancel, and we email you before every renewal (7 days ahead for yearly plans, 3 for monthly) with the amount and date.</p>
        <ul>
          <li>Cancel in one step from Settings, Plan &amp; billing. You keep the plan until the end of the period you paid for and are not charged again.</li>
          <li>Ending a plan never deletes your work: the account becomes read-only and you can download everything at any time.</li>
          <li>Refunds follow the <Link href="/refunds">refund policy</Link> (its terms are still to be confirmed).</li>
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
    No advertising or analytics cookies and no trackers. Because everything here is needed for Cue to work, there is no cookie banner to click through.
    <strong> DRAFT, needs legal review.</strong>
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
        <li><strong>A reviewer key</strong>, if you comment through a review link without an account: a random code so you can edit or delete your own comments. Cue stores only a scrambled copy of it.</li>
        <li><strong>Small reminders</strong>, such as that you have seen a meeting&apos;s transcription notice in this tab, or how you like the Library laid out.</li>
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
  { id: 'none', title: 'Why there is no cookie banner', body: <><p>The law asks for your consent before a site stores things it does not need, such as advertising or analytics cookies. Everything above is needed to sign you in, keep your settings or save your recording, so it does not need a banner. If Cue ever adds anything optional, we will ask first and update this page.</p><p>Cue does count which steps creators reach (for example a first recording or a first invite) to improve the product. That count is made on Cue&apos;s servers, linked only to your account id, and stores nothing in your browser, so it is not a cookie; you can switch it off in Settings &gt; Privacy &amp; data (&ldquo;Share product usage&rdquo;).</p></> },
  { id: 'control', title: 'Your choices', body: <p>You can delete or block cookies and site data in your browser settings. If you block Cue&apos;s cookies you will not be able to sign in, and clearing site data during a take deletes any parts not yet uploaded. You can download or delete everything in your account from Settings. Questions go to <Mail />.</p> },
];
