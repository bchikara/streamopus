'use client';

import React, { type RefObject } from 'react';
import { Send } from 'lucide-react';

interface ChatComposerProps {
  canSend: boolean;
  refused: boolean;
  /** The server's slow-down notice while this person sends too fast; null otherwise. */
  slow?: string | null;
  value: string;
  setValue: (v: string) => void;
  quick: ReadonlyArray<string>;
  cueOffer?: (input: string, clear: () => void) => React.ReactNode;
  inputRef: RefObject<HTMLInputElement | null>;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onSend: (text?: string) => void;
}

/** The pinned box under the chat: refusal lines, cue-card offer, quick messages, the input and Send. */
export function ChatComposer({ canSend, refused, slow = null, value, setValue, quick, cueOffer, inputRef, onChange, onSend }: ChatComposerProps) {
  const onKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      onSend();
    }
  };
  return (
    <div
      className="flex-shrink-0 border-t-[1.5px] border-black bg-white p-3"
      // The docked Sheet already clears the home indicator on phones.
      style={{ paddingBottom: '1rem' }}
    >
      {!canSend && <p role="status" className="rounded-[12px] bg-[#F6F7F8] px-3 py-2.5 text-center text-[14px] text-black">{refused ? 'Your last message was not sent: the host' : 'The host'} has turned off chat for guests. You can still read it.</p>}
      {canSend && cueOffer?.(value, () => setValue(''))}
      {canSend && slow && <p role="status" className="mb-2 px-1 text-[13px] text-[#4A4E55]">{slow}</p>}
      {canSend && !slow && refused && <p role="status" className="mb-2 px-1 text-[13px] text-[#4A4E55]">Your last message was not sent. It is back in the box to try again.</p>}
      {canSend && !value && quick.length > 0 && (
        <div className="-mx-1 mb-2 flex gap-1.5 overflow-x-auto px-1 pb-1" aria-label="Quick messages">
          {quick.map((q) => (
            <button key={q} type="button" onClick={() => onSend(q)}
              className="shrink-0 rounded-full border-[1.5px] border-black/20 bg-white px-3 py-1 text-[13px] text-black [@media(pointer:coarse)]:min-h-[44px] [@media(pointer:coarse)]:px-4 transition-colors hover:border-black hover:bg-[#F6F7F8] focus-visible:outline focus-visible:outline-2 focus-visible:outline-black">
              {q}
            </button>
          ))}
        </div>
      )}
      <div hidden={!canSend} className="overflow-hidden rounded-full border-[1.5px] border-black bg-white">
        <div className="flex items-center gap-2 py-1 pl-4 pr-1">
          <input
            maxLength={4000}
            ref={inputRef}
            type="text"
            value={value}
            onChange={onChange}
            onKeyPress={onKeyPress}
            placeholder="Message the studio"
            aria-label="Message the studio"
            className="min-w-0 flex-1 bg-transparent text-[15px] text-black outline-none placeholder:text-[#4A4E55] [@media(pointer:coarse)]:text-[16px]"
            style={{ fontSize: '16px' }}
          />
          <button
            onClick={() => onSend()}
            disabled={!value.trim()}
            aria-label="Send"
            className={`grid h-9 w-9 place-items-center rounded-full transition-colors [@media(pointer:coarse)]:h-11 [@media(pointer:coarse)]:w-11 focus-visible:outline focus-visible:outline-2 focus-visible:outline-black ${
              value.trim() ? 'bg-black text-white' : 'bg-[#F6F7F8] text-black/30 cursor-not-allowed'
            }`}
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
