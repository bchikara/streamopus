'use client';

import { StudioDemo } from './StudioDemo';
import { Comparison } from './Comparison';
import { FEATURE_ART } from './feature-art';

/**
 * The studio half of the story. Riverside taught creators the idea ("recorded
 * locally, not over the internet"); we show it instead of claiming it: the live
 * call has a hole where Maya's Wi-Fi dropped, her own track underneath does not.
 * This is exactly what Cue's segmented local recording does (S-1).
 */

const FEATURES = [
  { kind: 'link', title: 'Guests join from a link', body: 'No download, no account. They open the link, check their mic and they are in.' },
  { kind: 'tracks', title: 'A track for every person', body: 'Separate audio and video for each guest, in sync and ready to edit.' },
  { kind: 'live', title: 'Go live while you record', body: 'Stream to YouTube, Twitch or any RTMP destination while the full-quality recording keeps going.' },
  { kind: 'prompter', title: 'Teleprompter', body: 'Your notes scroll at your pace, right under the camera.' },
  { kind: 'backdrop', title: 'Swap the background', body: 'Blur the room or replace it, without a green screen.' },
  { kind: 'screen', title: 'Share your screen', body: 'Show slides, a browser tab or a demo to your guests and your live audience.' },
] as const;

export function StudioSection() {
  return (
    <section id="studio" className="mx-auto max-w-[1280px] px-5 py-20 sm:px-8 sm:py-36" aria-labelledby="studio-title">
      <div className="grid gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-end lg:gap-20">
        <h2 id="studio-title" className="max-w-[16ch] font-tape-display [text-wrap:balance] text-[clamp(2rem,4.2vw,3.5rem)] font-medium leading-[1.02] tracking-[-0.025em]">
          The call can drop. The recording doesn&apos;t.
        </h2>
        <p className="max-w-[56ch] text-[17px] leading-relaxed text-[#4A4E55]">
          Cue records every person on their own device at full quality and uploads it in the background.
          Press Record, then slow down Maya&apos;s internet: the call gets blurry, her recording doesn&apos;t.
        </p>
      </div>

      <div className="mx-auto mt-10 max-w-[1100px] sm:mt-14">
        <StudioDemo />
      </div>

      <Comparison />

      <div className="mt-20 grid gap-8 sm:mt-32 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-end lg:gap-20">
        <h3 className="max-w-[18ch] font-tape-display text-[clamp(1.6rem,3vw,2.5rem)] font-medium leading-[1.05] tracking-[-0.02em] [text-wrap:balance]">
          Everything a studio needs, in a browser tab.
        </h3>
      </div>
      <ul className="mt-10 grid gap-x-14 gap-y-12 sm:mt-14 sm:grid-cols-2 sm:gap-y-16 lg:grid-cols-3">
        {FEATURES.map((f) => {
          const FeatureArt = FEATURE_ART[f.kind];
          return (
            <li key={f.title}>
              <div className="max-w-[280px] sm:max-w-[320px]"><FeatureArt /></div>
              <p className="mt-5 text-[19px] font-medium leading-snug">{f.title}</p>
              <p className="mt-1.5 max-w-[38ch] text-[15px] leading-relaxed text-[#4A4E55]">{f.body}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
