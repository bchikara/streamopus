'use client';

import { Mic } from 'lucide-react';
import type { StudioParticipant } from '@/contexts/studioTypes';
import { producersTalkingTo } from '@/lib/studio/routing';
import { useStageState } from '@/lib/studio/stageStore';

/**
 * Producers are present but never seen or recorded (Descript's Control Room
 * lists them under "Not recorded" so everyone knows who is listening). Two
 * small, calm surfaces: a chip while a producer talks to you, and a line
 * naming the producers in the room for guests.
 */

const nameOf = (participants: Map<string, StudioParticipant>, id: string) => participants.get(id)?.userName || 'Producer';

/** "Producer talking to you": shown only while a producer holds push-to-talk aimed at you. */
export function TalkbackChip({ me, participants }: { me: string; participants: Map<string, StudioParticipant> }) {
  const state = useStageState();
  const talking = state && me ? producersTalkingTo(state, me) : [];
  if (talking.length === 0) return null;
  const who = talking.map((id) => nameOf(participants, id)).join(', ');
  return (
    <div role="status" data-testid="talkback-chip" className="pointer-events-none fixed left-1/2 top-[7.25rem] z-50 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-full border-[1.5px] border-black bg-[#C7F000] px-3.5 py-1.5 text-[13px] font-semibold text-black shadow-[0_3px_0_0_#000]">
      <Mic size={14} aria-hidden="true" />
      <span className="truncate">{who} (producer) talking to you</span>
    </div>
  );
}

/** Producers in the room, for guests: "Yash · producer · not recorded". */
export function ProducersLine({ participants }: { participants: Map<string, StudioParticipant> }) {
  const producers = Array.from(participants.values()).filter((p) => p.role === 'producer');
  if (producers.length === 0) return null;
  return (
    // In the page's flow under the stage, never over a tile: small overlays must not cover name tags (Meet, Riverside).
    <p data-testid="producers-line" className="mx-auto mt-1 w-max max-w-[calc(100%-1.5rem)] shrink-0 truncate rounded-full border-[1.5px] border-black/15 bg-white px-3 py-0.5 text-[12px] text-[#4A4E55]">
      {producers.map((p) => `${p.userName || 'Producer'} · producer · not recorded`).join('  ·  ')}
    </p>
  );
}
