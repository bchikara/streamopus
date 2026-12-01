'use client';

import { useEffect, useRef } from 'react';
import { FOCUS, TAP } from '@/components/tape/ui';
import { PLATFORM_LABEL, shownText, type ChatAir, type StreamChatMessage } from '@/lib/studio/streamChat';

/**
 * The highlight lane above the feed: Super Chats, Super Stickers, members,
 * gifts, Bits and subs, newest on the right. References:
 * - YouTube Studio live chat: paid messages sit in a ticker across the top
 *   of the chat, so they are never lost in a fast-moving feed.
 * - Twitch: Cheers and Hype Chats are pinned above chat for a while.
 * - Restream Chat / StreamYard: one click puts a message on stream.
 * So the lane is a quiet strip that only appears once there is something in
 * it; each chip names the person and the amount, and one click shows that
 * message on stream (again to take it off). The Alerts card is separate and
 * hears these events from its own sources; the lane never counts them.
 */

interface Props {
  lane: StreamChatMessage[];
  mask: boolean;
  air: ChatAir | null;
  busy: boolean;
  onShow: (m: StreamChatMessage) => void;
}

export function HighlightLane({ lane, mask, air, busy, onShow }: Props) {
  const box = useRef<HTMLUListElement>(null);
  const shown = lane.filter((m) => !m.hidden && !m.removed);
  // A new chip scrolls into view at the right, like the ticker.
  useEffect(() => { if (box.current) box.current.scrollLeft = box.current.scrollWidth; }, [shown.length]);
  if (!shown.length) return null;
  return (
    <section aria-label="Super Chats, members and Bits" className="flex-shrink-0 border-b border-[#E3E5E8] px-3 py-2" data-testid="streamchat-lane">
      <ul ref={box} className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {shown.map((m) => {
          const on = air?.id === m.id;
          return (
            <li key={m.id} className="shrink-0">
              <button type="button" disabled={busy} aria-pressed={on} onClick={() => onShow(m)}
                title={`${m.author} on ${PLATFORM_LABEL[m.platform]}: ${shownText(m, mask)}. ${on ? 'On stream: click to take it off.' : 'Click to show it on stream.'}`}
                className={`flex max-w-[220px] flex-col items-start rounded-[14px] border-[1.5px] border-black px-3 py-1.5 text-left ${on ? 'bg-black text-white' : 'bg-[#C7F000] text-black'} disabled:opacity-60 ${TAP} ${FOCUS}`}>
                <span className="text-[13px] font-semibold">{m.highlight?.label}</span>
                <span className="w-full truncate text-[12px]">{m.author}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
