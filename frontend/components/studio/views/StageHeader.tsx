'use client';

import type { ReactNode } from 'react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, FOCUS } from '@/components/tape/ui';

/**
 * The line above the stage, for the host and producers. StreamYard's studio
 * and Riverside's producer mode keep the stage picture clear and put its
 * state beside it (which scene is on air, what is waiting, who you are
 * talking to); vMix Call and OBS Studio Mode do the same with a label row
 * over the program monitor. Everything here used to float over the video
 * and covered the picture producers watch.
 */

export type StageView = 'program' | 'people';

interface StageHeaderProps {
  /** The scene on air, only while scenes matter (lib/studio/sceneVisibility.ts): it brings the People / Stream view switch. */
  sceneName?: string;
  /** Something really goes out (a stream, or the finished show while a take runs): "On air", else "Ready" (studio roles audit #3). */
  onAir?: boolean;
  /** How many people are on stage (the stream shows them). */
  onStageCount: number;
  view: StageView;
  onView: (v: StageView) => void;
  /** The on-air scene was edited while a stream or the finished show is going: send the edit to viewers. */
  pending?: { onSend: () => void };
  /** A private talk I started; `offAir`: the host is live, and the stream does not carry them meanwhile. */
  talk?: { name: string; onEnd: () => void; offAir?: boolean };
  /** Right side: the producer's own seat. */
  self?: ReactNode;
}

const SEG = `rounded-full px-3 py-1 text-[13px] font-medium max-sm:min-h-11 max-sm:px-4 hover:bg-[#F6F7F8] aria-checked:bg-black aria-checked:text-white aria-checked:hover:bg-black ${FOCUS}`;

export function StageHeader({ sceneName, onAir = false, onStageCount, view, onView, pending, talk, self }: StageHeaderProps) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-1 pb-2.5">
      {sceneName ? (
        <div role="radiogroup" aria-label="Stage shows" className="flex gap-0.5 rounded-full border-[1.5px] border-black bg-white p-0.5">
          {/* People first and by default: whoever joins sees the faces in the call; the stream's design view is one click away (owner, 2026-11-24). */}
          {([['people', 'People'], ['program', 'Stream view']] as const).map(([v, label]) => (
            <button key={v} type="button" role="radio" aria-checked={view === v} onClick={() => onView(v)}
              title={v === 'program' ? 'What viewers of the stream see: the on-air scene with its design' : 'Everyone in the call as tiles'} className={SEG}>{label}</button>
          ))}
        </div>
      ) : (
        <h2 className="pl-1 font-tape-display text-[16px] font-medium">Stage</h2>
      )}
      {/* OBS labels it Program until you stream; StreamYard and Restream show LIVE only while broadcasting. */}
      {sceneName && <span className={CHIP} data-testid="scene-chip"><span className={`mr-1 inline-block h-1.5 w-1.5 rounded-full align-middle ${onAir ? 'bg-[#FF3B1F]' : 'bg-black'}`} aria-hidden="true" />{onAir ? 'On air' : 'Ready'} · {sceneName}</span>}
      <span className="text-[13px] text-[#4A4E55]">{onStageCount === 0 ? 'Nobody on stage' : `${onStageCount} on stage`}</span>

      {pending && (
        <span role="status" className="flex min-w-0 items-center gap-2 text-[13px]">
          <span className="min-w-0 truncate text-[#4A4E55]">Edited while on air. Viewers still see the earlier version.</span>
          <button type="button" onClick={pending.onSend} className={`${BTN_PRIMARY_SM} !px-3 !py-1 !text-[13px] max-sm:min-h-11`}>Send to air</button>
        </span>
      )}
      {talk && (
        <span role="status" className="flex items-center gap-2 rounded-full bg-[#C7F000] py-0.5 pl-3 pr-0.5 text-[13px] font-semibold">
          Talking privately with {talk.name}
          <button type="button" onClick={talk.onEnd} className={`${BTN_SECONDARY} !px-3 !py-0.5 !text-[13px] max-sm:min-h-11`}>End talk</button>
        </span>
      )}
      {talk?.offAir && <span role="status" className="text-[13px] text-[#4A4E55]">You&rsquo;re off air while talking privately</span>}
      {self && <div className="ml-auto min-w-0">{self}</div>}
    </div>
  );
}
