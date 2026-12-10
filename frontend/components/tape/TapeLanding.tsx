import Link from 'next/link';
import { tapeFontVars } from './fonts';
import { SiteFooter, SiteNav } from './SiteChrome';
import { EditBay } from './EditBay';
import { ClipSequence } from './ClipSequence';
import { StudioSection } from './StudioSection';
import { AiSection, Workers } from './AiSections';
import { LiveSection } from './LiveSections';
import { MoreSection } from './MoreSection';
import { PostCalendar } from './PostCalendar';
import { GrowSection, Promises, Proof } from './LandingPromises';
import { SignupButton } from './SignupButton';
import { FOCUS } from './ui';

/**
 * Cue landing, direction "The Tape": a white lightbox with one real episode
 * on it. The hero plays the episode over its own timeline; right under it,
 * four written promises answer the worries creators raise before any feature
 * (reports/Creator tool user needs.md: lost recordings, billing, AI that acts
 * alone, training). Then the pipeline in order: record, live, AI pass, clips,
 * the assistants, growth. Riverside and Descript lead with the product
 * surface; Linear and Loom put plain, checkable statements next to it. Every
 * claim on the page is a thing Cue does today; prices live only on /pricing,
 * which reads them from the server.
 */

const TEXT_LINK = `rounded font-medium text-black underline decoration-[#C7F000] decoration-[3px] underline-offset-[6px] hover:decoration-black ${FOCUS}`;

function Hero() {
  const intro = (
    <div className="grid gap-8 pt-2 sm:pt-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end lg:gap-16">
      <h1 id="hero-title" className="font-tape-display text-[clamp(2.4rem,5.6vw,5rem)] font-medium leading-[0.98] tracking-[-0.035em] [text-wrap:balance]">
        Record one conversation. Leave with a week of posts.
      </h1>
      <div className="lg:pb-2">
        <p className="max-w-[44ch] text-[18px] leading-relaxed text-[#4A4E55]">
          Cue is a recording studio that does the cutting too. Record your guests in full quality, then get the
          best moments back as captioned clips and drafted posts for every platform, ready for your OK.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-4 text-[16px]">
          <SignupButton>Start recording free</SignupButton>
          <a href="#promises" className={TEXT_LINK}>Why your recording is safe</a>
        </div>
      </div>
    </div>
  );
  return (
    <section aria-labelledby="hero-title" className="pb-20 sm:pb-28">
      <EditBay intro={intro} />
    </section>
  );
}

function Closing() {
  return (
    <section aria-labelledby="closing-title" className="border-t border-[#E3E5E8]">
      <div className="mx-auto grid max-w-[1280px] items-center gap-14 px-5 py-24 sm:px-8 sm:py-36 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
        <div>
          <h2 id="closing-title" className="max-w-[15ch] font-tape-display text-[clamp(2.2rem,4.4vw,4rem)] font-medium leading-[1] tracking-[-0.03em] [text-wrap:balance]">
            Your next episode already has a week of clips in it.
          </h2>
          <p className="mt-6 max-w-[42ch] text-[18px] leading-relaxed text-[#4A4E55]">
            Record it in Cue and they come back cut, captioned and drafted, waiting for your OK in the calendar.
            Free to start, no card needed.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-x-6 gap-y-4 text-[16px]">
            <SignupButton>Start recording free</SignupButton>
            <Link href="/pricing" className={TEXT_LINK}>Compare plans</Link>
          </div>
        </div>
        <div className="mx-auto w-full max-w-[720px]"><PostCalendar /></div>
      </div>
    </section>
  );
}

export function TapeLanding() {
  return (
    <main id="main" className={`${tapeFontVars} min-h-screen overflow-x-clip bg-white font-tape text-black antialiased`}>
      <SiteNav />
      <Hero />
      <Promises />
      <StudioSection />
      <LiveSection />
      <AiSection />
      <ClipSequence />
      <Workers />
      <GrowSection />
      <MoreSection />
      <Proof />
      <Closing />
      <SiteFooter />
    </main>
  );
}
