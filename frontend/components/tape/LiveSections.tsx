import { AutopilotArt, LayoutsArt } from './live-art';
import { LiveClipScene } from './LiveClipScene';
import { BroadcastScene } from './BroadcastScene';

/**
 * Going live, then posting while live. Illustration-led on purpose: each
 * section opens on one large drawing that carries the idea, with a smaller
 * drawing and two lines of copy for the supporting feature.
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

function Supporting({ art, title, body }: { art: React.ReactNode; title: string; body: string }) {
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
      <div className="mx-auto max-w-[1280px] px-5 py-28 sm:px-8 sm:py-36">
        <SectionHead
          id="live-title"
          title="Go live everywhere at once."
          body="One studio, every channel: YouTube, TikTok, Twitch, LinkedIn, Facebook, X or any RTMP address. Your guests join with a link, and your viewers watch wherever they already are."
        />
        <div className="mx-auto mt-16 max-w-[1100px]"><BroadcastScene /></div>
        <div className="mt-24">
          <Supporting
            art={<LayoutsArt />}
            title="Your show, your layout."
            body="Switch between solo, side by side, spotlight and vertical in one click, or build your own grid and save it as a template with your colours and lower thirds."
          />
        </div>
      </div>
    </section>
  );
}

export function LiveClipsSection() {
  return (
    <section id="live-clips" className="mx-auto max-w-[1280px] px-5 py-28 sm:px-8 sm:py-36" aria-labelledby="live-clips-title">
      <SectionHead
        id="live-clips-title"
        title="Clips go out while you're still live."
        body="Cue watches the stream with you. When a moment lands, it cuts the clip, captions it and drafts the post, then asks you on your phone. One tap and it's out while your audience is still watching."
      />
      <div className="mx-auto mt-16 max-w-[1100px]"><LiveClipScene /></div>
      <div className="mt-24">
        <Supporting
          art={<AutopilotArt />}
          title="Ask first, or autopilot. Your call, per platform."
          body="Every clip waits for your approval, or for a producer's. Once you trust it, switch a platform to autopilot and leave the rest on ask first."
        />
      </div>
    </section>
  );
}
