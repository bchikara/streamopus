import Link from 'next/link';
import { tapeFontVars } from './fonts';
import { SiteFooter, SiteNav } from './SiteChrome';
import { EditBay } from './EditBay';
import { ClipSequence } from './ClipSequence';
import { StudioSection } from './StudioSection';
import { AiSection, Workers } from './AiSections';
import { LiveClipsSection, LiveSection } from './LiveSections';
import { MoreSection } from './MoreSection';
import { PostCalendar } from './PostCalendar';

/**
 * Cue landing, direction "The Tape": a white lightbox with one real episode
 * on it. The hero plays the episode over its own timeline, the scroll
 * sequence cuts it into posts, and the studio section shows why the
 * recording survives a bad connection. Studio and engine get equal weight.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black';

function Hero() {
  const intro = (
    <div className="grid gap-8 pt-6 sm:pt-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end lg:gap-16">
      <h1 id="hero-title" className="font-tape-display text-[clamp(2.6rem,5.6vw,5rem)] font-medium leading-[0.98] tracking-[-0.035em] [text-wrap:balance]">
        Record one conversation. Leave with a week of posts.
      </h1>
      <div className="lg:pb-2">
        <p className="max-w-[44ch] text-[18px] leading-relaxed text-[#4A4E55]">
          Cue is a recording studio that does the cutting too. Talk with your guests in full quality,
          then get the best moments back as clips for every platform, captioned and scheduled.
        </p>
        <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-3 text-[16px]">
          <Link href="/signup" className={`rounded-full border-2 border-black bg-[#C7F000] px-6 py-3 font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] ${FOCUS}`}>
            Start recording free
          </Link>
          <a href="#clips" className={`rounded font-medium text-black underline decoration-[#C7F000] decoration-[3px] underline-offset-[6px] hover:decoration-black ${FOCUS}`}>
            See how clips are made
          </a>
        </div>
      </div>
    </div>
  );
  return (
    <section aria-labelledby="hero-title" className="pb-24 sm:pb-32">
      <EditBay intro={intro} />
    </section>
  );
}

function Closing() {
  return (
    <section aria-labelledby="closing-title" className="border-t border-[#E3E5E8]">
      <div className="mx-auto grid max-w-[1280px] items-center gap-14 px-5 py-28 sm:px-8 sm:py-36 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
        <div>
          <h2 id="closing-title" className="max-w-[15ch] font-tape-display text-[clamp(2.4rem,4.4vw,4rem)] font-medium leading-[1] tracking-[-0.03em] [text-wrap:balance]">
            Your next episode already has a week of clips in it.
          </h2>
          <p className="mt-6 max-w-[42ch] text-[18px] leading-relaxed text-[#4A4E55]">
            Record it in Cue and they come out on their own: cut, captioned and waiting in your calendar.
            Free to start, no card needed.
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-x-6 gap-y-3 text-[16px]">
            <Link href="/signup" className={`rounded-full border-2 border-black bg-[#C7F000] px-6 py-3 font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] ${FOCUS}`}>
              Start recording free
            </Link>
            <Link href="/pricing" className={`rounded font-medium text-black underline decoration-[#C7F000] decoration-[3px] underline-offset-[6px] hover:decoration-black ${FOCUS}`}>
              Compare plans
            </Link>
          </div>
        </div>
        <div className="mx-auto w-full max-w-[720px]"><PostCalendar /></div>
      </div>
    </section>
  );
}

export function TapeLanding() {
  return (
    <main className={`${tapeFontVars} min-h-screen overflow-x-clip bg-white font-tape text-black antialiased`}>
      <SiteNav />
      <Hero />
      <StudioSection />
      <LiveSection />
      <LiveClipsSection />
      <AiSection />
      <ClipSequence />
      <Workers />
      <MoreSection />
      <Closing />
      <SiteFooter />
    </main>
  );
}
