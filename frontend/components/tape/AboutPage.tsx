import Link from 'next/link';
import { Check } from 'lucide-react';
import { OnePlaceArt, OneToolArt, RecordFirstArt, YouDecideArt, YoursArt } from './about-art';
import { tapeFontVars } from './fonts';
import { SiteFooter, SiteNav } from './SiteChrome';

/**
 * About, written to stay true before launch: why Cue exists, what it holds
 * itself to, and an honest status of what is built, being built and next.
 * No user counts, ratings or uptime figures until there are real ones.
 */

const BELIEFS = [
  { art: RecordFirstArt, title: 'The recording comes first.', body: 'A lost take cannot be fixed in editing. Everyone records on their own device in full quality, so a bad connection never costs you the conversation.' },
  { art: YouDecideArt, title: 'AI does the busywork. You make the calls.', body: 'Cue finds the moments, cuts the clips and drafts the posts. Nothing goes out under your name without your yes.' },
  { art: OnePlaceArt, title: 'One place, one price.', body: 'Recording, streaming, editing, clipping and publishing work on the same recording, so nothing gets exported, re-uploaded or lost between tools.' },
  { art: YoursArt, title: 'Your work stays yours.', body: 'You own everything you record. We do not sell it, and we do not train AI models for anyone else on it.' },
] as const;

const STATUS = [
  { stage: 'Working today', items: ['The studio: invite guests with a link', 'Recording on every guest’s own device, safe through dropped connections', 'Transcription and translation'] },
  { stage: 'Being built now', items: ['Finding the best moments and cutting clips', 'Captions and post drafts', 'Scheduling and publishing'] },
  { stage: 'Next', items: ['Going live on several platforms at once', 'Clips posted while you are still live, with your approval', 'Brand kits and layout templates'] },
] as const;

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-black';
const H2 = 'font-tape-display text-[clamp(2rem,4.2vw,3.5rem)] font-medium leading-[1.02] tracking-[-0.025em] [text-wrap:balance]';

export function AboutPage() {
  return (
    <main className={`${tapeFontVars} min-h-screen overflow-x-clip bg-white font-tape text-black antialiased`}>
      <SiteNav />
      <section className="mx-auto grid max-w-[1280px] items-center gap-14 px-5 pb-24 pt-12 sm:px-8 sm:pt-20 lg:grid-cols-[minmax(0,6fr)_minmax(0,6fr)] lg:gap-16" aria-labelledby="about-title">
        <div>
          <h1 id="about-title" className="font-tape-display text-[clamp(2.4rem,5vw,4.4rem)] font-medium leading-[1] tracking-[-0.03em] [text-wrap:balance]">
            Creators should spend the week creating, not juggling tools.
          </h1>
          <p className="mt-6 max-w-[46ch] text-[18px] leading-relaxed text-[#4A4E55]">
            A creator who records, streams, edits, clips and posts usually pays for a separate tool for each, and loses
            hours moving files between them. Cue puts the whole job in one place, built around the recording itself.
          </p>
        </div>
        <div className="mx-auto w-full max-w-[560px]"><OneToolArt /></div>
      </section>

      <section className="border-t border-[#E3E5E8]" aria-labelledby="beliefs-title">
        <div className="mx-auto max-w-[1280px] px-5 py-24 sm:px-8 sm:py-32">
          <h2 id="beliefs-title" className={`max-w-[18ch] ${H2}`}>What we hold ourselves to.</h2>
          <ul className="mt-16 grid gap-x-16 gap-y-20 md:grid-cols-2">
            {BELIEFS.map(({ art: Art, title, body }) => (
              <li key={title}>
                <div className="max-w-[400px]"><Art /></div>
                <p className="mt-6 text-[22px] font-medium leading-snug tracking-[-0.01em]">{title}</p>
                <p className="mt-2 max-w-[46ch] text-[16px] leading-relaxed text-[#4A4E55]">{body}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="border-t border-[#E3E5E8] bg-[#F6F7F8]" aria-labelledby="status-title">
        <div className="mx-auto max-w-[1280px] px-5 py-24 sm:px-8 sm:py-32">
          <div className="grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-end lg:gap-20">
            <h2 id="status-title" className={`max-w-[16ch] ${H2}`}>Where Cue is today.</h2>
            <p className="max-w-[52ch] text-[17px] leading-relaxed text-[#4A4E55]">
              We would rather tell you exactly what works than promise everything at once. Here is the honest state of the product.
            </p>
          </div>
          <Roadmap />
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-5 py-24 sm:px-8 sm:py-32" aria-labelledby="join-title">
        <div className="grid items-center gap-10 rounded-[28px] border-2 border-black bg-[#C7F000] p-8 sm:p-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <div>
            <h2 id="join-title" className={`max-w-[16ch] ${H2}`}>Record your next episode in Cue.</h2>
            <p className="mt-4 max-w-[44ch] text-[17px] leading-relaxed">Free to start, no card needed. Bring a guest and see what a dropped connection does to your track: nothing.</p>
            <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 text-[16px]">
              <Link href="/signup" className={`rounded-full border-2 border-black bg-[#C7F000] px-6 py-3 font-semibold text-black shadow-[0_4px_0_0_#000] transition-[transform,box-shadow] active:translate-y-[2px] active:shadow-[0_2px_0_0_#000] ${FOCUS}`}>Start recording free</Link>
              <Link href="/contact" className={`rounded font-medium underline decoration-black decoration-2 underline-offset-[6px] ${FOCUS}`}>Talk to us</Link>
            </div>
          </div>
          <div className="mx-auto w-full max-w-[360px] rounded-[20px] bg-white p-4"><RecordFirstArt /></div>
        </div>
      </section>
      <SiteFooter />
    </main>
  );
}

/**
 * Three stops on one track. The line is solid up to where Cue is now and
 * dashed after it, so progress reads before any text does.
 */
function Roadmap() {
  return (
    <div className="mt-16">
      <div className="relative hidden h-10 md:block" aria-hidden>
        <span className="absolute left-[16.66%] right-[50%] top-1/2 h-[3px] -translate-y-1/2 bg-black" />
        <span className="absolute left-[50%] right-[16.66%] top-1/2 -translate-y-1/2 border-t-[3px] border-dashed border-[#9AA0A8]" />
        {STATUS.map((s, i) => (
          <span key={s.stage} className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style={{ left: `${16.66 + i * 33.33}%` }}>
            {i === 0 && <span className="grid h-10 w-10 place-items-center rounded-full border-2 border-black bg-[#C7F000]"><Check size={18} strokeWidth={3} /></span>}
            {i === 1 && (
              <span className="relative grid h-10 w-10 place-items-center rounded-full border-2 border-black bg-white">
                <span className="absolute inset-0 animate-ping rounded-full bg-[#FF3B1F] opacity-25 motion-reduce:animate-none" />
                <span className="h-3.5 w-3.5 rounded-full bg-[#FF3B1F]" />
              </span>
            )}
            {i === 2 && <span className="block h-10 w-10 rounded-full border-2 border-dashed border-[#9AA0A8] bg-[#F6F7F8]" />}
          </span>
        ))}
      </div>
      <ol className="mt-6 grid gap-4 md:grid-cols-3">
        {STATUS.map((s, i) => (
          <li key={s.stage} className={`rounded-[22px] p-6 ${i === 0 ? 'border-2 border-black bg-[#C7F000]' : i === 1 ? 'border-2 border-black bg-white' : 'border border-dashed border-[#9AA0A8] bg-transparent'}`}>
            <p className="text-[20px] font-semibold">{s.stage}</p>
            {i === 1 && <p className="mt-1 text-[14px] font-medium text-[#C42A14]">We are here</p>}
            <ul className="mt-4 space-y-3 text-[16px] leading-snug">
              {s.items.map((it) => (
                <li key={it} className="flex gap-2.5">
                  {i === 0 ? <Check size={18} strokeWidth={2.6} className="mt-0.5 shrink-0" /> : <span className={`mt-2 h-1.5 w-1.5 shrink-0 rounded-full ${i === 1 ? 'bg-[#FF3B1F]' : 'bg-[#9AA0A8]'}`} />}
                  <span className={i === 2 ? 'text-[#4A4E55]' : ''}>{it}</span>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </div>
  );
}
