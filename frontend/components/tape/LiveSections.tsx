import { LayoutsArt } from './live-art';
import { BroadcastScene } from './BroadcastScene';

/**
 * Going live. Illustration-led on purpose: the section opens on one large
 * drawing that carries the idea, with a smaller drawing and two lines of copy
 * for the supporting feature. Supporting is shared with AiSections (Workers).
 */

const HEADING = 'font-tape-display [text-wrap:balance] text-[clamp(2rem,4.2vw,3.5rem)] font-medium leading-[1.02] tracking-[-0.025em]';
const BODY = 'text-[17px] leading-relaxed text-[#4A4E55]';

function SectionHead({ id, title, body }: { id: string; title: string; body: string }) {
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-end lg:gap-20">
      <h2 id={id} className={`max-w-[16ch] ${HEADING}`}>{title}</h2>
      <p className={`max-w-[56ch] ${BODY}`}>{body}</p>
    </div>
  );
}

export function Supporting({ art, title, body }: { art: React.ReactNode; title: string; body: string }) {
  return (
    <div className="grid items-center gap-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] md:gap-16">
      <div className="mx-auto w-full max-w-[420px]">{art}</div>
      <div>
        <p className="text-[24px] font-medium leading-snug tracking-[-0.01em]">{title}</p>
        <p className={`mt-3 max-w-[44ch] ${BODY}`}>{body}</p>
      </div>
    </div>
  );
}

export function LiveSection() {
  return (
    <section id="live" className="border-t border-[#E3E5E8]" aria-labelledby="live-title">
      <div className="mx-auto max-w-[1280px] px-5 py-20 sm:px-8 sm:py-36">
        <SectionHead
          id="live-title"
          title="Go live everywhere at once."
          body="Sign in to YouTube or Twitch, or paste the stream key for TikTok, LinkedIn, Facebook or any other platform that takes RTMP, and stream to several at once. Your guests join with a link; your viewers watch wherever they already are."
        />
        <div className="mx-auto mt-10 max-w-[1100px] sm:mt-16"><BroadcastScene /></div>
        <div className="mt-16 sm:mt-24">
          <Supporting
            art={<LayoutsArt />}
            title="Your show, your layout."
            body="Switch between solo, side by side, spotlight and vertical in one click, or build your own layout and save it with your colours, logo and name tags."
          />
        </div>
      </div>
    </section>
  );
}
