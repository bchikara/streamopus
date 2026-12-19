import Link from 'next/link';
import { BarChart3, CalendarClock, CloudUpload, Info, MessageSquareReply, Mic2, PencilLine, Podcast, ReceiptText, ShieldCheck, Ticket } from 'lucide-react';
import { FOCUS } from './ui';
import { PROOF } from './landing-proof';

/**
 * The worries creators raise first (reports/Creator tool user needs.md): a lost
 * recording, a bill they cannot get out of, AI that acts on its own, their work
 * training someone's model. Linear's and Loom's home pages answer these in a
 * plain block of short, checkable statements, each pointing at where it is
 * written down; we do the same, and every line here is a thing Cue does today.
 * Server components: no JavaScript ships for these sections.
 */

const HEADING = 'font-tape-display [text-wrap:balance] text-[clamp(2rem,4.2vw,3.5rem)] font-medium leading-[1.02] tracking-[-0.025em]';
const BODY = 'text-[17px] leading-relaxed text-[#4A4E55]';
const LINK = `rounded font-medium text-black underline decoration-[#C7F000] decoration-[3px] underline-offset-[6px] hover:decoration-black ${FOCUS}`;

const PROMISES = [
  {
    icon: CloudUpload,
    title: 'Your recording is saved while you talk.',
    body: 'Everyone records on their own device at full quality. Every few seconds is kept on that device and uploaded as you go, so a dropped call, a crash or a refresh picks up where it stopped.',
    link: { href: '#studio', label: 'Watch it survive a bad connection' },
  },
  {
    icon: ReceiptText,
    title: 'You can leave in one step.',
    body: 'Cancel from Settings, with no chat to get through. We email you before every renewal: 3 days ahead for monthly plans and 7 for yearly. AI hours come with your plan, so there are no credits to buy.',
    link: { href: '/pricing#faq', label: 'Read the billing questions' },
  },
  {
    icon: PencilLine,
    title: 'AI drafts. You approve.',
    body: 'Clips, posts and comment replies arrive as drafts for you to check, edit or skip. Autopilot is something you switch on for one account at a time, with daily and weekly limits.',
    link: { href: '#engine', label: 'See a draft being made' },
  },
  {
    icon: ShieldCheck,
    title: 'Your work does not train AI.',
    body: 'We do not sell your recordings and we do not use them to train AI models. Download everything you made at any time; moving to a smaller plan never deletes it.',
    link: { href: '/privacy', label: 'Read the privacy policy' },
  },
] as const;

export function Promises() {
  return (
    <section id="promises" className="border-t border-[#E3E5E8] bg-[#F6F7F8]" aria-labelledby="promises-title">
      <div className="mx-auto max-w-[1280px] px-5 py-20 sm:px-8 sm:py-32">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-end lg:gap-20">
          <h2 id="promises-title" className={`max-w-[15ch] ${HEADING}`}>Four promises, written down.</h2>
          <p className={`max-w-[54ch] ${BODY}`}>
            Lost recordings, bills you cannot get out of, AI that acts on its own. Creators told us what made them
            leave their last tool. This is what Cue does instead.
          </p>
        </div>
        <ul className="mt-14 grid gap-5 md:grid-cols-2">
          {PROMISES.map(({ icon: Icon, title, body, link }) => (
            <li key={title} className="flex flex-col rounded-[22px] border-2 border-black bg-white p-6 shadow-[0_4px_0_0_#000] sm:p-8">
              <span className="grid h-11 w-11 place-items-center rounded-full border-2 border-black bg-[#C7F000]" aria-hidden="true">
                <Icon size={20} strokeWidth={2.2} />
              </span>
              <h3 className="mt-5 text-[22px] font-semibold leading-snug tracking-[-0.01em]">{title}</h3>
              <p className="mt-2 max-w-[52ch] flex-1 text-[16px] leading-relaxed text-[#4A4E55]">{body}</p>
              <p className="mt-5 text-[15px]">
                {link.href.startsWith('#') ? <a href={link.href} className={LINK}>{link.label}</a> : <Link href={link.href} className={LINK}>{link.label}</Link>}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** Audience growth: what Cue does after the clip exists. Only what ships today (results readers: YouTube and TikTok). */
const GROW = [
  { icon: CalendarClock, title: 'One calendar for six platforms', body: 'YouTube, TikTok, Instagram, Facebook, LinkedIn and X, each post written for its platform and placed in the posting times you choose.' },
  { icon: Podcast, title: 'A podcast feed that is yours', body: 'Every episode goes into your own RSS feed, ready to submit to Apple Podcasts and Podcast Index.' },
  { icon: Ticket, title: 'Webinars people can sign up for', body: 'A registration page, reminder emails and a replay, so the people who missed it live still see it.' },
  { icon: MessageSquareReply, title: 'Every comment in one inbox', body: 'Comments from YouTube, Instagram and Facebook in one place, with a reply drafted for each that you can send or change.' },
  { icon: BarChart3, title: 'See what worked', body: 'Views and engagement come back for your YouTube and TikTok posts, beside the clip that earned them.' },
  { icon: Mic2, title: 'Go live where they already are', body: 'Sign in to YouTube or Twitch, or paste a stream key for any platform that takes RTMP, and stream to several at once.' },
] as const;

export function GrowSection() {
  return (
    <section id="grow" className="border-t border-[#E3E5E8]" aria-labelledby="grow-title">
      <div className="mx-auto max-w-[1280px] px-5 py-20 sm:px-8 sm:py-32">
        <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-end lg:gap-20">
          <h2 id="grow-title" className={`max-w-[16ch] ${HEADING}`}>Then help the right people find it.</h2>
          <p className={`max-w-[54ch] ${BODY}`}>
            Most creators say growing an audience is the hard part, not making the episode. Cue carries each
            recording to the places your audience already spends time, and tells you what landed.
          </p>
        </div>
        <ul className="mt-14 grid gap-x-12 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
          {GROW.map(({ icon: Icon, title, body }) => (
            <li key={title} className="border-t-2 border-black pt-5">
              <Icon size={22} strokeWidth={2} aria-hidden="true" />
              <h3 className="mt-3 text-[19px] font-semibold leading-snug">{title}</h3>
              <p className="mt-1.5 max-w-[40ch] text-[15px] leading-relaxed text-[#4A4E55]">{body}</p>
            </li>
          ))}
        </ul>
        <p className="mt-12 flex items-start gap-2.5 text-[15px] leading-relaxed text-[#4A4E55]">
          <Info size={18} className="mt-[3px] shrink-0" aria-hidden="true" />
          <span>Posting to each platform switches on as its review with that platform is approved.</span>
        </p>
      </div>
    </section>
  );
}

/** Real quotes and names only (landing-proof.ts). Renders nothing until the owner adds them. */
export function Proof() {
  if (PROOF.length === 0) return null;
  return (
    <section className="border-t border-[#E3E5E8]" aria-labelledby="proof-title">
      <div className="mx-auto max-w-[1280px] px-5 py-20 sm:px-8 sm:py-32">
        <h2 id="proof-title" className={`max-w-[18ch] ${HEADING}`}>From people who record with Cue.</h2>
        <ul className="mt-14 grid gap-5 md:grid-cols-3">
          {PROOF.map((p) => (
            <li key={p.name} className="rounded-[22px] border-2 border-black bg-white p-6 shadow-[0_4px_0_0_#000]">
              <blockquote className="text-[17px] leading-relaxed">{p.quote}</blockquote>
              <p className="mt-4 text-[15px] font-semibold">{p.name}</p>
              <p className="text-[14px] text-[#6B6F76]">{p.role}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
