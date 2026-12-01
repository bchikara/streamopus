'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, INPUT, MENU, MENU_ITEM, SEGMENT, SEGMENTED } from '../ui';
import { fillReply, SAVED_REPLIES } from '@/lib/support/inboxFormat';
import { useFocusScope } from '@/lib/a11y/useFocusScope';

/**
 * One composer with a Reply / Note switch (Help Scout and Front: the note is
 * typed where the reply would be, so nobody opens a second box, and the
 * switch says loudly who will read it). Saved replies drop into the text
 * for editing (Intercom macros), never send on their own. Cmd/Ctrl+Enter sends.
 */

export type ComposeMode = 'reply' | 'note';

interface Props {
  personName: string;
  closed: boolean;
  busy: boolean;
  error: string | null;
  onReply: (body: string, close: boolean) => Promise<boolean>;
  onNote: (body: string) => Promise<boolean>;
}

function SavedReplies({ onPick }: { onPick: (body: string) => void }) {
  const [open, setOpen] = useState(false);
  const menu = useFocusScope<HTMLDivElement>(open, () => setOpen(false), { trap: false });
  return (
    <div className="relative">
      <button type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={`${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`}>
        Saved replies <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div ref={menu} role="menu" aria-label="Saved replies" className={`absolute bottom-full left-0 z-20 mb-2 w-72 ${MENU}`}>
          {SAVED_REPLIES.map((r) => (
            <button key={r.id} role="menuitem" type="button" className={MENU_ITEM} onClick={() => { onPick(r.body); setOpen(false); }}>{r.label}</button>
          ))}
        </div>
      )}
    </div>
  );
}

export function InboxComposer({ personName, closed, busy, error, onReply, onNote }: Props) {
  const [mode, setMode] = useState<ComposeMode>('reply');
  const [text, setText] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { box.current?.focus(); }, [mode]);

  const send = async (close: boolean) => {
    const body = text.trim();
    if (!body || busy) return;
    const ok = mode === 'note' ? await onNote(body) : await onReply(body, close);
    if (ok) setText('');
  };
  const pick = (body: string) => {
    const filled = fillReply(body, personName, window.location.origin);
    setText((t) => (t.trim() ? `${t.trimEnd()}\n\n${filled}` : filled));
    box.current?.focus();
  };
  const note = mode === 'note';

  return (
    <form className={`border-t-[1.5px] border-black px-4 py-3 ${note ? 'bg-[#F6F7F8]' : 'bg-white'}`} onSubmit={(e) => { e.preventDefault(); void send(false); }}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div role="radiogroup" aria-label="Write" className={SEGMENTED}>
          <button type="button" role="radio" aria-checked={!note} onClick={() => setMode('reply')} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>Reply</button>
          <button type="button" role="radio" aria-checked={note} onClick={() => setMode('note')} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>Note</button>
        </div>
        <p className="text-[12px] text-[#4A4E55]">{note ? 'Only the Cue team sees notes.' : `${personName} sees this${closed ? ', and sending reopens it' : ''}.`}</p>
      </div>
      <label htmlFor="inbox-compose" className="sr-only">{note ? 'Internal note' : `Reply to ${personName}`}</label>
      <textarea
        id="inbox-compose"
        ref={box}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void send(false); } }}
        rows={4}
        maxLength={4000}
        placeholder={note ? 'What the team should know (never sent)' : 'Write a reply'}
        className={`${INPUT} resize-y !text-[14px] ${note ? '!border-dashed' : ''}`}
      />
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        {note ? <span /> : <SavedReplies onPick={pick} />}
        <div className="flex items-center gap-2">
          <p role="alert" className="text-[12px] text-[#FF3B1F]">{error}</p>
          {!note && !closed && (
            <button type="button" disabled={!text.trim() || busy} onClick={() => void send(true)} className={`${BTN_SECONDARY} !py-1.5 !text-[13px]`}>Send and close</button>
          )}
          <button type="submit" disabled={!text.trim() || busy} className={`${BTN_PRIMARY_SM} ${FOCUS}`}>{busy ? 'Sending…' : note ? 'Add note' : 'Send'}</button>
        </div>
      </div>
    </form>
  );
}
