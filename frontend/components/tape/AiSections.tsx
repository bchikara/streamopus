import { AiPass } from './AiPass';
import { CleanupArt, ClipperArt, EngagerArt, PublisherArt } from './illustrations';
import { AutopilotArt } from './live-art';
import { Supporting } from './LiveSections';

/**
 * The engine half of the page. The dark block is the hands-on demo (the AI
 * working on a transcript); the workers below say who does what afterwards,
 * each with its own illustration. Copy promises approval by default, since
 * that is how the workers ship (manual first, autopilot opt-in).
 */

const HEADING = 'font-tape-display [text-wrap:balance] text-[clamp(2rem,4.2vw,3.5rem)] font-medium leading-[1.02] tracking-[-0.025em]';

export function AiSection() {
  return (
    <section id="engine" className="border-t border-[#E3E5E8]" aria-labelledby="engine-title">
      <div className="mx-auto max-w-[1280px] px-5 py-20 sm:px-8 sm:py-36">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-end lg:gap-20">
          <h2 id="engine-title" className={`max-w-[15ch] ${HEADING}`}>
            Press stop. Cue does the busywork.
          </h2>
          <p className="max-w-[54ch] text-[17px] leading-relaxed text-[#4A4E55]">
            A few minutes after you finish, the transcript is in and Cue has been through it: the ums gone,
            the dead air shorter, the best moment marked and a post drafted. Try it on Maya and Sam.
          </p>
        </div>
        <div className="mt-12">
          <AiPass />
        </div>
      </div>
    </section>
  );
}

const WORKERS = [
  { name: 'Clipper', art: ClipperArt, title: 'Finds the moments and cuts them', body: 'Ranks every stretch of the episode by how well it stands on its own, then cuts it to 9:16, 1:1 or 16:9 with the speaker in frame and captions on.' },
  { name: 'Clean-up', art: CleanupArt, title: 'Makes everyone sound good', body: 'Evens out levels between guests and takes down hum, clicks and room echo, on every track.' },
  { name: 'Publisher', art: PublisherArt, title: 'Fills your week', body: 'Writes the post for each platform and puts each clip in the next of the posting times you set.' },
  { name: 'Engager', art: EngagerArt, title: 'Helps you reply', body: 'Drafts replies to comments on YouTube, Instagram and Facebook. Nothing is sent until you approve it, unless you turn on autopilot.' },
] as const;

export function Workers() {
  return (
    <section id="workers" className="mx-auto max-w-[1280px] px-5 py-20 sm:px-8 sm:py-36" aria-labelledby="workers-title">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-end lg:gap-20">
        <h2 id="workers-title" className={`max-w-[16ch] ${HEADING}`}>
          Four assistants, working on every episode.
        </h2>
        <p className="max-w-[54ch] text-[17px] leading-relaxed text-[#4A4E55]">
          Each one runs when you ask, or on autopilot once you trust it. Either way, you see everything
          before it goes out.
        </p>
      </div>
      <ul className="mt-10 grid gap-x-16 gap-y-14 sm:mt-16 md:grid-cols-2 md:gap-y-20">
        {WORKERS.map(({ name, art: Art, title, body }) => (
          <li key={name}>
            <div className="max-w-[300px] sm:max-w-[420px]"><Art /></div>
            <p className="mt-4 text-[15px] font-medium text-[#6B6F76] sm:mt-6">{name}</p>
            <p className="mt-1 text-[22px] font-medium leading-snug tracking-[-0.01em]">{title}</p>
            <p className="mt-2 max-w-[46ch] text-[16px] leading-relaxed text-[#4A4E55]">{body}</p>
          </li>
        ))}
      </ul>
      <div className="mt-16 sm:mt-24">
        <Supporting
          art={<AutopilotArt />}
          title="Ask first, or autopilot. Your call, per account."
          body="Every clip and post starts as a draft waiting for you, or for a producer you invite. Once you trust it, switch one account to autopilot, with a daily and weekly limit, and leave the rest on ask first."
        />
      </div>
    </section>
  );
}
