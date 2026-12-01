'use client';

import { Eye, EyeOff, MonitorUp, MonitorX, Reply } from 'lucide-react';
import { FOCUS, TAP } from '@/components/tape/ui';
import { PLATFORM_LABEL, REMOVED_LINE, shownText, timeOf, type ModAction, type PlatformStatus, type StreamChatMessage } from '@/lib/studio/streamChat';
import { ModMenu } from './ModMenu';

/**
 * One viewer message in the Audience feed. Pattern from Restream Chat and
 * Ecamm's Comments window: the platform named on every message (you answer a
 * YouTube viewer differently from a Twitch one), and Twitch's mod view for the
 * actions: they sit on the message itself, shown on hover or keyboard focus,
 * never in a separate menu. The message on stream is outlined in lime with an
 * "On stream" label (StreamYard marks the featured comment the same way), so
 * the host always knows what viewers see. A hidden message folds to one line
 * the crew can undo. Moderation sits in the same hover row as a small menu
 * (ModMenu.tsx); a message removed on the platform stays as one dim line
 * saying what happened (YouTube Studio keeps "Message removed" in place).
 * Paid and member events carry their label in lime (YouTube's coloured
 * Super Chat card, Twitch's Cheer highlight) and also sit in the lane above.
 */

interface Props {
  m: StreamChatMessage;
  mask: boolean;
  onAir: boolean;
  busy: boolean;
  onShow: () => void;
  onHide: (hidden: boolean) => void;
  onReply: () => void;
  statuses: PlatformStatus[];
  onMod: (action: ModAction) => void;
  onAllow: (platform: 'youtube' | 'twitch' | 'facebook') => void;
}

const ACTION = `grid h-8 w-8 place-items-center rounded-full border-[1.5px] border-black bg-white text-black hover:bg-[#F6F7F8] disabled:opacity-40 ${TAP} ${FOCUS}`;

function Actions({ m, onAir, busy, onShow, onHide, onReply, statuses, onMod, onAllow }: Omit<Props, 'mask'>) {
  return (
    <div className="flex gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 [@media(pointer:coarse)]:opacity-100">
      <button type="button" className={ACTION} disabled={busy} onClick={onShow} aria-label={onAir ? 'Take off stream' : 'Show on stream'} title={onAir ? 'Take off stream' : 'Show on stream'}>
        {onAir ? <MonitorX className="h-4 w-4" aria-hidden="true" /> : <MonitorUp className="h-4 w-4" aria-hidden="true" />}
      </button>
      <button type="button" className={ACTION} disabled={busy} onClick={onReply} aria-label="Reply" title="Reply">
        <Reply className="h-4 w-4" aria-hidden="true" />
      </button>
      <button type="button" className={ACTION} disabled={busy} onClick={() => onHide(true)} aria-label="Hide message" title="Hide from the crew and the stream">
        <EyeOff className="h-4 w-4" aria-hidden="true" />
      </button>
      {m.platform !== 'cue' && <ModMenu m={m} statuses={statuses} busy={busy} btn={ACTION} onAct={onMod} onAllow={onAllow} />}
    </div>
  );
}

export function AudienceRow(props: Props) {
  const { m, mask, onAir, onHide, busy } = props;
  if (m.removed) {
    return (
      <li className="rounded-[14px] px-3 py-1.5 text-[13px] text-[#4A4E55]" data-testid="streamchat-removed">
        <span className="font-medium text-black">{m.author}</span> · {REMOVED_LINE[m.removed]} on {PLATFORM_LABEL[m.platform]}
      </li>
    );
  }
  if (m.hidden) {
    return (
      <li className="flex items-center justify-between gap-2 rounded-[14px] px-3 py-1.5 text-[13px] text-[#4A4E55]">
        <span>Hidden message from {m.author}</span>
        <button type="button" disabled={busy} onClick={() => onHide(false)} className={`inline-flex items-center gap-1 rounded-full px-2 py-1 font-medium text-black hover:bg-[#F6F7F8] ${TAP} ${FOCUS}`}>
          <Eye className="h-3.5 w-3.5" aria-hidden="true" /> Unhide
        </button>
      </li>
    );
  }
  return (
    <li className={`group relative rounded-[14px] px-3 py-2 ${onAir ? 'border-2 border-black bg-[#C7F000]/25' : 'hover:bg-[#F6F7F8] focus-within:bg-[#F6F7F8]'}`}>
      <div className="flex items-center gap-1.5 text-[12px]">
        <span className="rounded-full bg-black px-2 py-0.5 font-medium text-white">{PLATFORM_LABEL[m.platform]}</span>
        <span className="min-w-0 truncate text-[13px] font-semibold text-black">{m.author}</span>
        {m.badges.map((b) => <span key={b} className="rounded-full bg-white px-1.5 py-0.5 font-medium text-[#4A4E55] ring-1 ring-[#E3E5E8]">{b}</span>)}
        {m.highlight && <span className="rounded-full border-[1.5px] border-black bg-[#C7F000] px-2 py-0.5 font-semibold text-black">{m.highlight.label}</span>}
        {onAir && <span className="rounded-full border-[1.5px] border-black bg-[#C7F000] px-2 py-0.5 font-semibold text-black">On stream</span>}
        <span className="ml-auto shrink-0 tabular-nums text-[#4A4E55]">{timeOf(m.at)}</span>
      </div>
      <p className="mt-1 break-words text-[14px] leading-snug text-black">{shownText(m, mask)}</p>
      <div className="absolute right-2 top-1.5">
        <Actions {...props} />
      </div>
    </li>
  );
}
