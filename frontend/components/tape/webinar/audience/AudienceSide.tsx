'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Send } from 'lucide-react';
import { PollCard } from '@/components/studio/interact/PollCard';
import { QaTab } from '@/components/studio/interact/QaTab';
import { needsMe, type InteractAction, type InteractView } from '@/lib/studio/interact';
import type { ChatLine } from '@/lib/webinar/audience';
import { ICON_BTN_SM, INPUT, SEGMENT, SEGMENTED } from '../../ui';
import type { Answer } from './useAudience';

/**
 * Talking back without a camera (YouTube Live chat beside the player, Slido
 * tabs for Q&A and polls, Zoom Webinars' attendee panel): one card with Chat,
 * Q&A and Polls. Q&A and polls are the studio's own cards, so attendees see
 * exactly what guests in the studio see. A new poll lights its tab instead of
 * popping over the show. Refusals (slow down, chat off for you) are one calm
 * line that clears itself.
 */

type Tab = 'chat' | 'qa' | 'polls';
const NOTICE_MS = 5_000;

function ChatTab({ chat, chatOn, muted, closed, send }: { chat: ChatLine[]; chatOn: boolean; muted: boolean; closed?: string; send: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement | null>(null);
  useEffect(() => {
    const el = list.current;
    // Follow new lines only when the reader is already at the bottom (YouTube chat).
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 80) el.scrollTop = el.scrollHeight;
  }, [chat]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await send(text.trim())) setText('');
    setBusy(false);
  };
  if (!chatOn) return <p className="px-1 text-[14px] text-[#4A4E55]">Chat is off for this event. Ask in Q&amp;A instead.</p>;
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <ol ref={list} aria-label="Chat" aria-live="polite" className="min-h-[200px] flex-1 space-y-1.5 overflow-y-auto rounded-[12px] bg-white p-3 lg:min-h-0">
        {chat.length === 0 && <li className="text-[14px] text-[#4A4E55]">No messages yet. Say hello.</li>}
        {chat.map((l) => <li key={l.id} className="break-words text-[14px] leading-snug"><span className="font-semibold">{l.name}</span>{l.badge && <span data-member-badge className="ml-1 rounded-full bg-[#C7F000] px-1.5 py-px align-middle text-[11px] font-semibold text-black ring-1 ring-black" title={`Member: ${l.badge}`}>{l.badge}</span>} {l.text}</li>)}
      </ol>
      {closed
        ? <p className="px-1 text-[13px] text-[#4A4E55]">{closed}</p>
        : muted
        ? <p className="px-1 text-[13px] text-[#4A4E55]">The host turned off chat for you.</p>
        : (
          <form onSubmit={(e) => void submit(e)} className="flex items-center gap-2">
            <input aria-label="Message" value={text} maxLength={500} onChange={(e) => setText(e.target.value)} placeholder="Say something" className={INPUT} />
            <button type="submit" aria-label="Send" disabled={busy || !text.trim()} className={ICON_BTN_SM}><Send size={15} aria-hidden="true" /></button>
          </form>
        )}
    </div>
  );
}

function PollsTab({ view, act }: { view: InteractView; act: (a: InteractAction) => Promise<boolean> }) {
  const polls = [...view.polls].reverse().sort((a, b) => (a.status === 'open' ? -1 : 0) - (b.status === 'open' ? -1 : 0));
  if (!polls.length) return <p className="px-1 text-[14px] text-[#4A4E55]">No poll right now. When the host starts one, it shows up here.</p>;
  return <div className="space-y-3">{polls.map((p) => <PollCard key={p.id} poll={p} crew={false} onAir={false} act={act} />)}</div>;
}

interface Props {
  chat: ChatLine[]; chatOn: boolean; muted: boolean; view: InteractView | null;
  /** Chat is on for the event but not open yet (before the waiting room, or no pre-show chat): why, instead of the box. */
  closed?: string;
  sendChat: (text: string) => Promise<Answer>; act: (a: InteractAction) => Promise<Answer>;
}

export function AudienceSide({ chat, chatOn, muted, closed, view, sendChat, act: sendAct }: Props) {
  const [tab, setTab] = useState<Tab>('chat');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(''), NOTICE_MS);
    return () => window.clearTimeout(id);
  }, [notice]);
  const answer = useCallback((r: Answer) => { setNotice(r.message && (!r.ok || r.message.startsWith('Sent')) ? r.message : r.ok ? '' : 'That did not go through.'); return r.ok; }, []);
  const send = useCallback(async (text: string) => answer(await sendChat(text)), [sendChat, answer]);
  const act = useCallback(async (a: InteractAction) => answer(await sendAct(a)), [sendAct, answer]);
  const tabs: Array<{ id: Tab; label: string; dot: boolean }> = [
    { id: 'chat', label: 'Chat', dot: false },
    { id: 'qa', label: 'Q&A', dot: false },
    { id: 'polls', label: 'Polls', dot: tab !== 'polls' && needsMe(view) },
  ];
  return (
    <section aria-label="Chat, questions and polls" className="flex min-h-0 flex-col gap-3 rounded-[20px] border-[1.5px] border-black bg-[#F6F7F8] p-3 lg:h-full">
      <div role="tablist" aria-label="Chat, questions or polls" className={SEGMENTED}>
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} aria-pressed={tab === t.id} onClick={() => setTab(t.id)} className={`${SEGMENT} relative flex-1 px-2`}>
            {t.label}
            {t.dot && <span aria-label="New poll" className="absolute right-2 top-1.5 h-2 w-2 rounded-full border border-black bg-[#C7F000]" />}
          </button>
        ))}
      </div>
      {notice && <p role="status" className="rounded-[12px] border-[1.5px] border-black/15 bg-white px-3 py-2 text-[13px]">{notice}</p>}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'chat' ? <ChatTab chat={chat} chatOn={chatOn} muted={muted} closed={closed} send={send} />
          : !view ? <p className="px-1 text-[14px] text-[#4A4E55]">Loading questions and polls.</p>
            : tab === 'qa' ? <QaTab view={view} crew={false} sessionId={view.sessionId} act={act} />
              : <PollsTab view={view} act={act} />}
      </div>
    </section>
  );
}
