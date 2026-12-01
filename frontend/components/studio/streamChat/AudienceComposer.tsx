'use client';

import { useState } from 'react';
import { Send, X } from 'lucide-react';
import { FOCUS, TAP } from '@/components/tape/ui';
import { MAX_REPLY, PLATFORM_LABEL, replyBlock, type PlatformStatus, type StreamChatMessage } from '@/lib/studio/streamChat';

/**
 * The reply box under the Audience feed. Restream Chat's rule: a reply goes
 * back to the platform the viewer wrote from, addressed to them (the server
 * adds "@name"). Where a platform cannot take replies the box stays visible
 * with the reason in one calm line instead of a button that fails (the
 * research's "disabled with a tooltip wherever the API can't post").
 */

interface Props {
  to: StreamChatMessage | null;
  statuses: PlatformStatus[];
  onCancel: () => void;
  onSend: (text: string) => Promise<boolean>;
}

export function AudienceComposer({ to, statuses, onCancel, onSend }: Props) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const blocked = to ? replyBlock(to, statuses) : '';
  const ready = Boolean(to) && !blocked && text.trim().length > 0 && !sending;
  const send = async () => {
    if (!ready) return;
    setSending(true);
    const ok = await onSend(text.trim());
    setSending(false);
    if (ok) setText('');
  };
  return (
    <div className="flex-shrink-0 border-t-[1.5px] border-black bg-white p-3" style={{ paddingBottom: '1rem' }}>
      {!to && <p className="px-1 text-[13px] text-[#4A4E55]">Pick Reply on a message to answer that viewer where they wrote.</p>}
      {to && (
        <div className="mb-2 flex items-center gap-2 px-1 text-[13px]">
          <span className="min-w-0 flex-1 truncate text-black">Replying to <b>{to.author}</b> on {PLATFORM_LABEL[to.platform]}</span>
          <button type="button" onClick={onCancel} aria-label="Cancel reply" className={`grid h-7 w-7 place-items-center rounded-full hover:bg-[#F6F7F8] ${TAP} ${FOCUS}`}>
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
      {to && blocked && <p role="status" className="rounded-[12px] bg-[#F6F7F8] px-3 py-2.5 text-[14px] text-black">{blocked}</p>}
      {to && !blocked && (
        <div className="flex items-center gap-2 rounded-full border-[1.5px] border-black bg-white py-1 pl-4 pr-1">
          <input
            autoFocus
            value={text}
            maxLength={MAX_REPLY}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void send(); } if (e.key === 'Escape') onCancel(); }}
            placeholder={`Reply on ${PLATFORM_LABEL[to.platform]}`}
            aria-label={`Reply to ${to.author} on ${PLATFORM_LABEL[to.platform]}`}
            className="min-w-0 flex-1 bg-transparent text-[16px] text-black outline-none placeholder:text-[#4A4E55]"
          />
          <button type="button" onClick={() => void send()} disabled={!ready} aria-label="Send reply"
            className={`grid h-9 w-9 place-items-center rounded-full border-2 border-black bg-[#C7F000] text-black disabled:opacity-40 ${TAP} ${FOCUS}`}>
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
