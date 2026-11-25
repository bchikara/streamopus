'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { BTN_PRIMARY_SM, DIALOG, FOCUS, INPUT } from '@/components/tape/ui';
import { tapeFontVars } from '@/components/tape/fonts';
import { isReplyableEmail, type SupportContext } from '@/lib/support/supportContext';
import { DiagnosticsCard } from './DiagnosticsCard';
import type { SupportMessage } from './supportApi';
import type { SupportChatState } from './useSupportChat';
import { useFocusScope } from '@/lib/a11y/useFocusScope';

/**
 * The support chat window. Intercom's and Crisp's messenger pattern: a small
 * panel docked bottom-right that leaves the page usable behind it (no modal,
 * the camera preview keeps running), one thread, a promise about reply time.
 * Riverside puts the same "Chat with us" in its lobby, where guests get stuck.
 */

interface Props {
  chat: SupportChatState;
  context: SupportContext;
  onClose: () => void;
}

function Bubble({ m }: { m: SupportMessage }) {
  const mine = m.from === 'person';
  return (
    <li className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
      {!mine && <span className="mb-0.5 text-[11px] font-medium text-[#4A4E55]">Cue team</span>}
      <p className={`max-w-[85%] whitespace-pre-wrap break-words rounded-[14px] px-3 py-2 text-[14px] ${mine ? 'bg-[#F6F7F8] text-black' : 'border-[1.5px] border-black bg-white text-black'}`}>{m.body}</p>
    </li>
  );
}

function ReplyNote({ email }: { email: string | null }) {
  return (
    <p role="status" className="text-[13px] text-[#4A4E55]">
      We usually reply within a few hours.{' '}
      {email ? <>We&apos;ll also email you at <span className="font-medium text-black">{email}</span>.</> : 'Keep this tab open and the reply shows up here.'}
    </p>
  );
}

function Messages({ chat }: { chat: SupportChatState }) {
  const end = useRef<HTMLLIElement>(null);
  const count = chat.thread?.messages.length ?? 0;
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [count]);
  const replyEmail = chat.thread?.replyEmail ?? chat.accountEmail;
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3" aria-live="polite">
      <ul className="flex flex-col gap-2.5">
        <li className="flex flex-col items-start">
          <span className="mb-0.5 text-[11px] font-medium text-[#4A4E55]">Cue team</span>
          <p className="max-w-[85%] rounded-[14px] border-[1.5px] border-black bg-white px-3 py-2 text-[14px]">Hi! Tell us what is going wrong and we will help you get in.</p>
        </li>
        {chat.thread?.messages.map((m) => <Bubble key={m.id} m={m} />)}
        <li ref={end} aria-hidden="true" />
      </ul>
      {chat.thread && <div className="mt-3"><ReplyNote email={replyEmail} /></div>}
      {chat.thread?.status === 'closed' && (
        <button type="button" onClick={chat.startNew} className={`mt-2 rounded text-[13px] font-medium underline ${FOCUS}`}>Start a new conversation</button>
      )}
    </div>
  );
}

export function SupportPanel({ chat, context, onClose }: Props) {
  const [body, setBody] = useState('');
  const [email, setEmail] = useState('');
  const [include, setInclude] = useState(true);
  const box = useRef<HTMLTextAreaElement>(null);
  // Escape closes and focus goes back to the Help button; Tab may leave (it is not modal).
  const panel = useFocusScope<HTMLElement>(true, onClose, { trap: false, autoFocus: false, closeOnBlur: false });
  useEffect(() => { box.current?.focus(); }, []);

  const isNew = !chat.thread;
  const needsEmail = !chat.accountEmail && !chat.thread?.replyEmail;
  const emailOk = !email.trim() || isReplyableEmail(email);

  const submit = async () => {
    const text = body.trim();
    if (!text || chat.sending || !emailOk) return;
    const typed = needsEmail && email.trim() ? email.trim() : undefined;
    const ok = await chat.send({ body: text, ...(isNew && include ? { context } : {}), ...(typed ? { replyEmail: typed } : {}) });
    if (ok) setBody('');
  };

  return (
    <section
      ref={panel}
      role="dialog"
      aria-labelledby="support-title"
      className={`${tapeFontVars} font-tape fixed bottom-4 right-4 z-[60] flex max-h-[min(620px,calc(100dvh-32px))] w-[min(380px,calc(100vw-32px))] flex-col overflow-hidden text-black max-sm:bottom-2 max-sm:right-2 max-sm:w-[calc(100vw-16px)] ${DIALOG}`}
    >
      <header className="flex items-start gap-3 border-b border-[#E3E5E8] px-4 py-3">
        <div className="min-w-0 flex-1">
          <h2 id="support-title" className="font-tape-display text-[18px] font-semibold leading-tight">Chat with support</h2>
          <p className="text-[12px] text-[#4A4E55]">Real people on the Cue team</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close support chat" className={`grid h-8 w-8 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><X size={17} /></button>
      </header>
      <Messages chat={chat} />
      <form className="flex flex-col gap-2 border-t border-[#E3E5E8] px-4 py-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        {isNew && <DiagnosticsCard context={context} include={include} onInclude={setInclude} />}
        {needsEmail && (
          <label className="flex flex-col gap-1 text-[12px] text-[#4A4E55]">
            Leave an email so we can reply
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" aria-invalid={!emailOk} className={`${INPUT} !py-2 !text-[14px]`} />
          </label>
        )}
        <label className="sr-only" htmlFor="support-message">Your message</label>
        <textarea
          id="support-message"
          ref={box}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(); } }}
          rows={3}
          maxLength={4000}
          placeholder={isNew ? 'What is happening? For example: my camera shows black.' : 'Write a reply'}
          className={`${INPUT} resize-none !text-[14px]`}
        />
        <div className="flex items-center justify-between gap-3">
          <p className="min-h-[1em] text-[12px] text-[#4A4E55]" role="alert">{chat.error ?? (!emailOk ? 'That email does not look right.' : '')}</p>
          <button type="submit" disabled={!body.trim() || chat.sending || !emailOk} className={BTN_PRIMARY_SM}>{chat.sending ? 'Sending…' : 'Send'}</button>
        </div>
      </form>
    </section>
  );
}
