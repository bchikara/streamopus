'use client';

import { useMemo } from 'react';
import { Hand, MicOff } from 'lucide-react';
import type { StudioParticipant } from '@/contexts/ResilientStudioContext';
import { useStageState } from '@/lib/studio/stageStore';
import { handRows, type PersonAction } from '@/lib/studio/attendeeControls';
import { Switch } from '@/components/tape/settings/parts';
import { BTN_SECONDARY, FOCUS } from '@/components/tape/ui';

/**
 * Raised hands in the order they went up, and "Mute everyone" for the people
 * running the show. Evidence (docs/redesign/STUDIO_RESEARCH.md): moderators
 * "don't remember who asked to speak first or second" (Jitsi #8104); a
 * StreamYard reviewer asked for one click to mute the whole panel.
 *
 * The order is the server's (backend services/attendeeState.ts), so everyone,
 * late joiners included, sees the same queue. From the queue the host or a
 * producer brings someone on stage or lowers their hand (Zoom's raised-hand
 * list, StreamYard's "Add to stream"). Mute all reaches guests only; with
 * "Host must allow unmute" on they stay muted until asked (Meet's "Turn off:
 * let people unmute themselves").
 */
interface Props {
  participants: Map<string, StudioParticipant>;
  canRun: boolean;
  onMuteAll?: () => void;
  /** Bring on stage / lower hand from the queue (host and producers). */
  onAction?: (action: PersonAction, userId: string) => void;
  /** "Host must allow unmute": the guest rule `unmute` turned around. */
  unmuteRule?: { mustAllow: boolean; onChange: (mustAllow: boolean) => void };
}

const SMALL = '!px-3 !py-1 !text-[13px] max-sm:min-h-11';

export function HandQueue({ participants, canRun, onMuteAll, onAction, unmuteRule }: Props) {
  const state = useStageState();
  const names = useMemo(() => new Map(Array.from(participants.values()).map((p) => [p.userId, p.userName || 'Guest'])), [participants]);
  // The server queue; before the first stage state, the hands people show (unordered fallback).
  const hands = state?.hands ?? Array.from(participants.values()).filter((p) => p.hasRaisedHand).map((p) => ({ userId: p.userId, at: 0 }));
  const queue = handRows(hands, names, state?.stage ?? []);
  const guests = Array.from(participants.values()).filter((p) => (p.role ?? 'guest') === 'guest');
  const unmuted = guests.filter((p) => p.isMicOn).length;

  // Mute everyone is about other people: hidden when you are alone.
  const canMuteAll = canRun && onMuteAll && guests.length > 0;
  if (!queue.length && !canMuteAll) return null;
  return (
    <div className="space-y-3">
      {queue.length > 0 && (
        <section aria-label="Raised hands" data-testid="hand-queue" className="rounded-[16px] border-[1.5px] border-black bg-[#C7F000]/30 p-3">
          <p className="mb-2 flex items-center gap-2 text-[13px] font-semibold"><Hand size={15} /> Hands raised</p>
          <ol className="space-y-1.5">
            {queue.map((p) => (
              <li key={p.userId} className="flex items-center gap-2 text-[14px]">
                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-white text-[11px] font-bold">{p.position}</span>
                <span className="min-w-0 flex-1 truncate">{p.name}{p.onStage ? <span className="text-[12px] text-[#4A4E55]"> · on stage</span> : null}</span>
                {canRun && onAction && !p.onStage && <button type="button" onClick={() => onAction('bring-on', p.userId)} className={`${BTN_SECONDARY} ${SMALL} bg-white`}>Bring on stage</button>}
                {canRun && onAction && <button type="button" onClick={() => onAction('lower-hand', p.userId)} aria-label={`Lower ${p.name}'s hand`} className={`rounded-full px-2 py-1 text-[13px] underline max-sm:min-h-11 ${FOCUS}`}>Lower</button>}
              </li>
            ))}
          </ol>
        </section>
      )}
      {canMuteAll && (
        <div className="space-y-2">
          <button type="button" onClick={onMuteAll} disabled={unmuted === 0} data-testid="mute-all"
            className="flex w-full items-center justify-center gap-2 rounded-full border-[1.5px] border-black bg-white py-2 text-[14px] font-medium transition-colors hover:bg-[#F6F7F8] disabled:opacity-40">
            <MicOff size={15} /> {unmuted === 0 ? 'Everyone is muted' : `Mute everyone (${unmuted})`}
          </button>
          {unmuteRule && (
            <div className="flex items-center justify-between gap-3 px-1 text-[13px]">
              <span><span className="font-medium">Host must allow unmute</span><span className="block text-[12px] text-[#4A4E55]">{unmuteRule.mustAllow ? 'Guests stay muted until you ask them.' : 'Guests can unmute themselves.'}</span></span>
              <Switch on={unmuteRule.mustAllow} onChange={unmuteRule.onChange} label="Host must allow unmute" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
