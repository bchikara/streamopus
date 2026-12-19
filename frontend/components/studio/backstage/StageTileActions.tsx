'use client';

import { ArrowDown, MessageCircle, Mic, MicOff, MoreHorizontal, PhoneOff, VideoOff, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { RemoveButton } from './RemoveButton';

/**
 * Hover actions on a guest's stage tile, for the host and producers: send
 * them backstage (also the fast way to pull someone off air), and talkback,
 * a private line to someone on stage (vMix/Zoom producers' top request).
 * Plus moderation as in Meet and Zoom: mute their mic, turn off their camera
 * (only they can turn either back on), and remove them.
 *
 * Touch screens (a producer on a phone) have no hover, and a row of five chips
 * wrapped over a small tile hid the name tag. There the row folds into one
 * Actions button; pressing it lays the actions over the tile until one is
 * used or it is closed (Meet's and Zoom's mobile tiles: one overflow button,
 * the name always readable).
 */

interface Props {
  name: string;
  talkingWithMe: boolean;
  talkBlockedReason?: string;
  onSendBackstage: () => void;
  onTalk: () => void;
  onEndTalk: () => void;
  micOn: boolean;
  camOn: boolean;
  onMute: (kind: 'mic' | 'camera') => void;
  onRemove: () => void;
  /** Set while guests cannot unmute themselves and this one is muted: lets them unmute. `asked` once sent. */
  askUnmute?: { asked: boolean; onAsk: () => void };
  /** More one-click controls (Spotlight, Presenter: attendee/PersonControls TileControls), given the same button style. */
  extra?: (btn: string) => ReactNode;
}

const BTN = 'flex h-9 [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:min-w-11 justify-center items-center gap-1.5 rounded-full bg-black/70 px-3 text-xs font-semibold text-white backdrop-blur-sm transition-colors hover:bg-black/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C7F000] disabled:cursor-not-allowed disabled:opacity-50';

function Actions({ name, talkingWithMe, talkBlockedReason, onSendBackstage, onTalk, onEndTalk, micOn, camOn, onMute, onRemove, askUnmute, extra }: Props) {
  return (
    <>
      {talkingWithMe
        ? <button type="button" onClick={onEndTalk} className={`${BTN} !bg-[#C7F000] !text-black`}><PhoneOff className="h-3.5 w-3.5" /> End talk</button>
        : <button type="button" onClick={onTalk} disabled={Boolean(talkBlockedReason)} title={talkBlockedReason ?? `Talk privately to ${name}. The rest of the stage won’t hear you.`} className={BTN}><MessageCircle className="h-3.5 w-3.5" /> Talk</button>}
      <button type="button" onClick={onSendBackstage} title={`Send ${name} backstage. Their recording stops until they’re back.`} className={BTN}><ArrowDown className="h-3.5 w-3.5" /> Backstage</button>
      {askUnmute && !micOn
        ? <button type="button" onClick={askUnmute.onAsk} disabled={askUnmute.asked} title={askUnmute.asked ? `${name} can unmute now` : `Let ${name} unmute. They turn the mic on themselves.`} className={BTN}><Mic className="h-3.5 w-3.5" /> {askUnmute.asked ? 'Asked' : 'Ask to unmute'}</button>
        : <button type="button" onClick={() => onMute('mic')} disabled={!micOn} aria-label={`Mute ${name}`} title={micOn ? `Mute ${name}. ${askUnmute ? 'They stay muted until you ask them to unmute.' : 'Only they can unmute.'}` : `${name} is muted`} className={BTN}><MicOff className="h-3.5 w-3.5" /></button>}
      <button type="button" onClick={() => onMute('camera')} disabled={!camOn} aria-label={`Turn off ${name}'s camera`} title={camOn ? `Turn off ${name}'s camera. Only they can turn it back on.` : `${name}'s camera is off`} className={BTN}><VideoOff className="h-3.5 w-3.5" /></button>
      {extra?.(BTN)}
      <RemoveButton name={name} onRemove={onRemove} className={`${BTN} hover:!bg-[#FF3B1F]`} />
    </>
  );
}

export function StageTileActions(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {/* Mouse: the row shows on hover or focus. */}
      <div className="absolute right-16 top-3 z-10 flex max-w-[calc(100%-5rem)] flex-wrap justify-end gap-1.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:hidden">
        <Actions {...props} />
      </div>
      {/* Touch: one button beside the pin; the actions open over the tile. */}
      <button type="button" aria-expanded={open} aria-label={`Actions for ${props.name}`} onClick={() => setOpen(true)}
        className={`${BTN} absolute right-16 top-3 z-10 hidden !px-0 [@media(hover:none)]:flex`}><MoreHorizontal className="h-4 w-4" /></button>
      {open && (
        <div role="group" aria-label={`Actions for ${props.name}`} onClickCapture={(e) => { const b = (e.target as HTMLElement).closest('button'); if (b && !b.getAttribute('aria-label')?.startsWith('Remove ')) window.setTimeout(() => setOpen(false), 0); }}
          className="absolute inset-0 z-30 hidden flex-wrap content-center justify-center gap-2 bg-black/80 p-3 [@media(hover:none)]:flex">
          <Actions {...props} />
          <button type="button" onClick={() => setOpen(false)} aria-label="Close actions" className={`${BTN} !bg-white !text-black`}><X className="h-4 w-4" /></button>
        </div>
      )}
    </>
  );
}
