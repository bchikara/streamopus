import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { tapeFontVars } from '../fonts';
import { SiteFooter, SiteNav } from '../SiteChrome';
import { CHIP, FOCUS, LIST_CARD } from '../ui';
import { GROUP_LABEL, guidePath, guidesByGroup, statusChip, type ConnectGuide } from '@/lib/help/connectGuides';
import { GuideBody, StatusLine } from './GuideBody';
import { TalkToPerson } from '@/components/support';

/**
 * The How to connect pages at /help/connect and /help/connect/<id>: the same
 * guides as the in-app panel, with an address support can send (Linear's and
 * Stripe's docs give every article its own URL). No sign-in needed, so a
 * guest or someone locked out can open them.
 */

const LINK = `font-medium text-black underline underline-offset-2 ${FOCUS}`;

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className={`${tapeFontVars} min-h-screen overflow-x-clip bg-white font-tape text-black antialiased`}>
      <SiteNav />
      <div className="mx-auto max-w-[760px] px-4 pb-24 pt-10 sm:px-8 sm:pt-16">{children}</div>
      <SiteFooter />
    </main>
  );
}

function GuideRow({ g }: { g: ConnectGuide }) {
  const chip = statusChip(g.status);
  return (
    <li>
      {/* Two columns from sm up: the text wraps in its own column and the chip
          keeps the right one, centred, on every row alike. Phones stack it under. */}
      <Link href={guidePath(g.id)} className={`grid grid-cols-1 gap-y-1 px-5 py-3.5 hover:bg-[#F6F7F8] sm:grid-cols-[1fr_auto] sm:items-center sm:gap-x-4 ${FOCUS}`}>
        <span className="min-w-0">
          <span className="block font-medium">{g.title}</span>
          <span className="block text-[14px] text-[#4A4E55]">{g.summary}</span>
        </span>
        {chip && <span className={`${CHIP} shrink-0 justify-self-start whitespace-nowrap sm:justify-self-end`} data-testid="guide-row-status">{chip}</span>}
      </Link>
    </li>
  );
}

export function ConnectGuideIndex() {
  return (
    <Shell>
      <h1 className="font-tape-display text-[clamp(2.2rem,5vw,3.4rem)] font-medium leading-[1.02] tracking-[-0.03em]">How to connect</h1>
      <p className="mt-4 max-w-[52ch] text-[17px] leading-relaxed text-[#4A4E55]">Step by step for every account and service you connect to Cue, with the usual errors and how to fix them.</p>
      <div className="mt-10 space-y-10">
        {guidesByGroup().map(({ group, guides }) => (
          <section key={group} aria-labelledby={`group-${group}`}>
            <h2 id={`group-${group}`} className="mb-3 text-[18px] font-semibold">{GROUP_LABEL[group]}</h2>
            <ul className={LIST_CARD}>{guides.map((g) => <GuideRow key={g.id} g={g} />)}</ul>
          </section>
        ))}
      </div>
      <p className="mt-12 text-[15px] text-[#4A4E55]">Still stuck? <TalkToPerson page="other" />: a person on the Cue team reads it, no bot.</p>
    </Shell>
  );
}

export function ConnectGuideArticle({ guide }: { guide: ConnectGuide }) {
  return (
    <Shell>
      <Link href="/help/connect" className={`inline-flex items-center gap-1.5 text-[14px] ${LINK}`}><ArrowLeft size={14} aria-hidden /> All guides</Link>
      <p className="mt-6 text-[14px] font-medium text-[#4A4E55]">{GROUP_LABEL[guide.group]}</p>
      <h1 className="mt-1 font-tape-display text-[clamp(2rem,4.5vw,3rem)] font-medium leading-[1.04] tracking-[-0.025em]">{guide.title}</h1>
      <p className="mt-3 text-[17px] text-[#4A4E55]">{guide.summary}</p>
      <StatusLine guide={guide} />
      <div className="mt-6 rounded-[20px] border-[1.5px] border-black px-6 py-1">
        <GuideBody guide={guide} />
      </div>
      <p className="mt-10 text-[15px] text-[#4A4E55]">Still stuck? <TalkToPerson page="other" />: a person on the Cue team reads it, no bot.</p>
    </Shell>
  );
}
