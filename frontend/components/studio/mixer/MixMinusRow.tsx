'use client';

import type { Socket } from 'socket.io-client';
import { Headphones } from 'lucide-react';
import { useStageState } from '@/lib/studio/stageStore';
import { FOCUS, LIST_CARD } from '@/components/tape/ui';

/**
 * Mix-minus for guests (rec-selective-mixminus; lib/audio/mixMinus.ts), in the Mixer. Pattern: vMix's and
 * a broadcast desk's per-caller mix-minus is one switch per return feed, next to the faders it follows, with
 * the promise said plainly: guests hear the show as mixed, never themselves. Host and producers.
 */
export function MixMinusRow({ socket, sessionId }: { socket: Socket | null; sessionId: string }) {
  const state = useStageState();
  const on = state?.sessionId === sessionId && state.mixMinus === true;
  return (
    <section aria-label="What guests hear" className="space-y-2">
      <h3 className="px-1 text-[13px] font-semibold">What guests hear</h3>
      <ul className={LIST_CARD}>
        <li>
          <button
            type="button" role="switch" aria-checked={on} data-testid="mix-minus"
            onClick={() => socket?.emit('mix:minus', { sessionId, on: !on })}
            className={`flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-[#F6F7F8] ${FOCUS}`}
          >
            <Headphones size={16} aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-medium">Mix-minus for guests</span>
              <span className="block text-[12px] text-[#4A4E55]">{on ? 'Guests hear everyone at the levels set here, never themselves.' : 'Off: guests hear everyone at full level.'}</span>
            </span>
            <span className={`relative h-5 w-8 shrink-0 rounded-full border-[1.5px] border-black ${on ? 'bg-[#C7F000]' : 'bg-white'}`}>
              <span className={`absolute top-[2px] h-3 w-3 rounded-full bg-black transition-[left] ${on ? 'left-[14px]' : 'left-[2px]'}`} />
            </span>
          </button>
        </li>
      </ul>
    </section>
  );
}
