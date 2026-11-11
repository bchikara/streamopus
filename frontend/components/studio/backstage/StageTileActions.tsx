'use client';

import { ArrowDown, MessageCircle, PhoneOff } from 'lucide-react';

/**
 * Hover actions on a guest's stage tile, for the host and producers: send
 * them backstage (also the fast way to pull someone off air), and talkback,
 * a private line to someone on stage (vMix/Zoom producers' top request).
 */

interface Props {
  name: string;
  talkingWithMe: boolean;
  talkBlockedReason?: string;
  onSendBackstage: () => void;
  onTalk: () => void;
  onEndTalk: () => void;
}

const BTN = 'flex h-9 items-center gap-1.5 rounded-full bg-black/70 px-3 text-xs font-semibold text-white backdrop-blur-sm transition-colors hover:bg-black/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cue-lime/60 disabled:cursor-not-allowed disabled:opacity-50';

export function StageTileActions({ name, talkingWithMe, talkBlockedReason, onSendBackstage, onTalk, onEndTalk }: Props) {
  return (
    <div className="absolute right-16 top-3 z-10 flex gap-1.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
      {talkingWithMe
        ? <button type="button" onClick={onEndTalk} className={`${BTN} !bg-cue-lime !text-cue-bg`}><PhoneOff className="h-3.5 w-3.5" /> End talk</button>
        : <button type="button" onClick={onTalk} disabled={Boolean(talkBlockedReason)} title={talkBlockedReason ?? `Talk privately to ${name}. The rest of the stage won’t hear you.`} className={BTN}><MessageCircle className="h-3.5 w-3.5" /> Talk</button>}
      <button type="button" onClick={onSendBackstage} title={`Send ${name} backstage. Their recording stops until they’re back.`} className={BTN}><ArrowDown className="h-3.5 w-3.5" /> Backstage</button>
    </div>
  );
}
