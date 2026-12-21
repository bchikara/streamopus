'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { BTN_PRIMARY_SM, FOCUS, INPUT, TAP } from '@/components/tape/ui';
import { tapeFontVars } from '@/components/tape/fonts';
import { isReplyableEmail, type SupportContext } from '@/lib/support/supportContext';
import { DiagnosticsCard } from './DiagnosticsCard';
import type { SupportMessage } from './supportApi';
import type { SupportChatState } from './useSupportChat';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { duration, expectedReply } from '@/lib/support/inboxFormat';

/**
 * The support chat window. Intercom's and Crisp's messenger pattern: a small
 * panel docked bottom-right that leaves the page usable behind it (no modal,
 * the camera preview keeps running), one thread, a promise about reply time.
 * Riverside puts the same "Chat with us" in its lobby, where guests get stuck.
 * Status under the thread follows Intercom's messenger and Help Scout's
 * Beacon: the reply-time promise up front, then one line saying whose turn
 * it is (waiting for the team, answered, solved). Per conversation it says
 * when to expect the reply ("by 3:40 PM today") and, once answered, how long
 * the reply took (Help Scout's reply-time report, shown to the person).
 * Named "Talk to a person" (prod-human-support): there is no bot in front of
 * the team; StreamYard's and Crowdcast's AI-bot support is a top one-star
 * complaint, Restream's human support its most praised trait. A known incident shows as
 * one calm line linking the status page (Statuspage pattern), never a modal.
 *
 * Below md it is a full-height sheet, as Intercom's, Linear's and Slack's
 * phone apps open a conversation (owner, 2026-12-21: the floating card sat on
 * the tab bar and read heavy): edge to edge over the tab bar, a header with
 * the title and a 44 px close, the thread scrolling in the middle, the
 * composer pinned at the bottom above the home indicator. Bubbles follow chat
 * apps: the team's in plain grey, yours in a lime tint, no outlines. The box
 * has one focus style (a thicker black edge), and Send stays readable as a
 * grey outline until there is something to send.
 */

/** The message box: one focus style, the black edge thickening (no lime halo plus an outer ring). 16 px on phones so iOS does not zoom. */
const BOX = 'w-full resize-none rounded-[12px] border-[1.5px] border-black bg-white px-3 py-2.5 text-[14px] text-black outline-none placeholder:text-[#6B6F76] max-sm:text-[16px] focus-visible:outline-none focus-visible:shadow-[0_0_0_1.5px_#000]';
/** Send before there is anything to send: a grey outline with readable text, not a faded lime button. */
const SEND_IDLE = `inline-flex items-center justify-center rounded-full border-[1.5px] border-[#C9CDD2] bg-white px-4 py-1.5 text-[14px] font-semibold text-[#4A4E55] ${TAP}`;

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
      <p className={`max-w-[85%] whitespace-pre-wrap break-words rounded-[14px] px-3 py-2 text-[14px] ${mine ? 'bg-[#C7F000]/40 text-black' : 'bg-[#F6F7F8] text-black'}`}>{m.body}</p>
    </li>
  );
}

function ReplyNote({ email, state, promise, expected, repliedIn }: { email: string | null; state: 'waiting' | 'answered' | 'closed'; promise: string; /** "by 3:40 PM today" */ expected: string | null; /** "2 h 5 min" */ repliedIn: string | null }) {
  if (state === 'closed') return <p role="status" className="text-[13px] text-[#4A4E55]">Marked as solved. Write again to open it back up.</p>;
  if (state === 'answered') return <p role="status" data-testid="support-replied-in" className="text-[13px] text-[#4A4E55]">The Cue team replied{repliedIn ? <> in <span className="font-medium text-black">{repliedIn}</span></> : ''}. Write back any time.</p>;
  return (
    <p role="status" data-testid="support-expected" className="text-[13px] text-[#4A4E55]">
      <span className="font-medium text-black">Waiting for a person on the Cue team.</span>{' '}
      {expected ? <>Expect a reply <span className="font-medium text-black">{expected}</span> (we reply within {promise}).</> : <>We usually reply within {promise}.</>}{' '}
      {email ? <>We&apos;ll also email you at <span className="font-medium text-black">{email}</span>.</> : 'Keep this tab open and the reply shows up here.'}
    </p>
  );
}

function NoticeLine({ notice }: { notice: NonNullable<SupportChatState['notice']> }) {
  return (
    <p className="mb-3 flex items-start gap-2 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[13px] text-black">
      <span aria-hidden="true" className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${notice.level === 'outage' ? 'bg-[#FF3B1F]' : 'bg-black'}`} />
      <span className="min-w-0">
        <span className="font-medium">Known issue:</span> {notice.body}{' '}
        <a href="/status" target="_blank" rel="noopener" className={`rounded underline ${FOCUS}`}>Status</a>
      </span>
    </p>
  );
}

function Messages({ chat }: { chat: SupportChatState }) {
  const end = useRef<HTMLLIElement>(null);
  const count = chat.thread?.messages.length ?? 0;
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [count]);
  const replyEmail = chat.thread?.replyEmail ?? chat.accountEmail;
  const t = chat.thread;
  const state = t ? t.state ?? (t.status === 'closed' ? 'closed' : t.messages[t.messages.length - 1]?.from === 'team' ? 'answered' : 'waiting') : 'waiting';
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3" aria-live="polite">
      {chat.notice && <NoticeLine notice={chat.notice} />}
      <ul className="flex flex-col gap-2.5">
        <li className="flex flex-col items-start">
          <span className="mb-0.5 text-[11px] font-medium text-[#4A4E55]">Cue team</span>
          <p className="max-w-[85%] rounded-[14px] bg-[#F6F7F8] px-3 py-2 text-[14px]">
            Hi! Tell us what is going wrong and a person on the team will help. Connecting a platform or a phone?{' '}
            <a href="/help/connect" target="_blank" rel="noopener" className={`rounded underline ${FOCUS}`}>See the how-to guides</a>.
          </p>
        </li>
        {chat.thread?.messages.map((m) => <Bubble key={m.id} m={m} />)}
        <li ref={end} aria-hidden="true" />
      </ul>
      {chat.thread && <div className="mt-3"><ReplyNote email={replyEmail} state={state} promise={chat.replyPromise} expected={expectedReply(t?.waitingSince, chat.replyHours, Date.now())} repliedIn={duration(t?.lastReplyMins)} /></div>}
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
  // Only once the server says this is a guest or signed out: a signed-in account's replies go to its own email,
  // and the field must not flash while the first load is on its way.
  const needsEmail = chat.signedIn === false && !chat.accountEmail && !chat.thread?.replyEmail;
  const emailOk = !email.trim() || isReplyableEmail(email);
  const ready = Boolean(body.trim()) && emailOk;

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
      data-testid="support-panel"
      className={`${tapeFontVars} font-tape fixed z-[60] flex flex-col overflow-hidden bg-white text-black max-md:inset-0 max-md:h-[100dvh] md:bottom-4 md:right-4 md:max-h-[min(620px,calc(100dvh-32px))] md:w-[min(380px,calc(100vw-32px))] md:rounded-[24px] md:border-2 md:border-black md:shadow-[0_6px_0_0_#000]`}
    >
      <header className="flex items-start gap-3 border-b border-[#E3E5E8] px-4 py-3 max-md:pr-2 max-md:pt-[max(12px,env(safe-area-inset-top))]">
        <div className="min-w-0 flex-1">
          <h2 id="support-title" className="font-tape-display text-[18px] font-semibold leading-tight">Talk to a person</h2>
          <p className="text-[12px] text-[#4A4E55]">A real person on the Cue team reads every message, never a bot. Usually replies within {chat.replyPromise}.</p>
        </div>
        <button type="button" onClick={onClose} aria-label="Close support chat" className={`grid h-8 w-8 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] max-md:h-11 max-md:w-11 ${FOCUS}`}><X size={17} className="max-md:h-5 max-md:w-5" aria-hidden /></button>
      </header>
      <Messages chat={chat} />
      <form className="flex flex-col gap-2 border-t border-[#E3E5E8] px-4 py-3 max-md:pb-[max(12px,env(safe-area-inset-bottom))]" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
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
          className={BOX}
        />
        <div className="flex items-center justify-between gap-3">
          <p className="min-h-[1em] text-[12px] text-[#4A4E55]" role="alert">{chat.error ?? (!emailOk ? 'That email does not look right.' : '')}</p>
          <button type="submit" disabled={!ready || chat.sending} className={ready ? `${BTN_PRIMARY_SM} ${TAP}` : SEND_IDLE}>{chat.sending ? 'Sending…' : 'Send'}</button>
        </div>
      </form>
    </section>
  );
}
