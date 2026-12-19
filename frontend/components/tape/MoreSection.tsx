import { BrandKitArt, EditByTextArt, LanguagesArt, StudioSoundArt } from './more-art';

/**
 * The jobs that usually mean another subscription, each with its own drawing
 * in the worker style. Two columns, generous rows: the drawings carry it.
 */

const ITEMS = [
  { art: BrandKitArt, title: 'Your brand on every frame', body: 'Logo, colours, fonts, name tags and frames, saved once and used on your streams and exports.' },
  { art: StudioSoundArt, title: 'Studio sound from any room', body: 'Background noise, echo and uneven levels are cleaned up after you stop recording.' },
  { art: EditByTextArt, title: 'Edit the video by editing the text', body: 'Delete a sentence in the transcript and it is gone from the video. No timeline needed.' },
  { art: LanguagesArt, title: 'Your recording, in other languages', body: 'The transcript translated and a natural voiceover made for the languages your audience speaks.' },
] as const;

export function MoreSection() {
  return (
    <section id="more" className="border-t border-[#E3E5E8]" aria-labelledby="more-title">
      <div className="mx-auto max-w-[1280px] px-5 py-20 sm:px-8 sm:py-36">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-end lg:gap-20">
          <h2 id="more-title" className="max-w-[16ch] font-tape-display text-[clamp(2rem,4.2vw,3.5rem)] font-medium leading-[1.02] tracking-[-0.025em] [text-wrap:balance]">
            Everything you used to need another tool for.
          </h2>
          <p className="max-w-[54ch] text-[17px] leading-relaxed text-[#4A4E55]">
            Branding, sound, editing and translation are already inside Cue, working on the same recording.
          </p>
        </div>
        <ul className="mt-10 grid gap-x-16 gap-y-14 sm:mt-16 md:grid-cols-2 md:gap-y-20">
          {ITEMS.map(({ art: Art, title, body }) => (
            <li key={title}>
              <div className="max-w-[300px] sm:max-w-[420px]"><Art /></div>
              <p className="mt-6 text-[22px] font-medium leading-snug tracking-[-0.01em]">{title}</p>
              <p className="mt-2 max-w-[46ch] text-[16px] leading-relaxed text-[#4A4E55]">{body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
