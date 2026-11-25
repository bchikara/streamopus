'use client';

import { BTN_SECONDARY } from '@/components/tape/ui';
import { parseCueMention } from '@/lib/studio/cueCards';
import type { CueCards } from './useCueCards';

/**
 * "@Sam wrap up" typed in chat by the host or a producer: offer to send it as
 * a cue card instead (StreamYard's @mention banner), so it pops on Sam's
 * screen rather than sitting in a chat panel they may not have open.
 */
export function ChatCueOffer({ cue, input, clear }: { cue: CueCards; input: string; clear: () => void }) {
  if (!cue.canSend) return null;
  const m = parseCueMention(input, cue.people);
  if (!m) return null;
  return (
    <div className="mb-2 flex items-center justify-between gap-2 rounded-[12px] bg-[#F6F7F8] px-3 py-2" data-testid="chat-cue-offer">
      <p className="min-w-0 truncate text-[13px] text-[#4A4E55]">Only {m.label} sees it, on their screen</p>
      <button type="button" onClick={() => { cue.send(m.to, m.text); clear(); }} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px] shrink-0`}>Send as cue card</button>
    </div>
  );
}
