'use client';

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Mic, Send, Share2, Trash2, X } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import { NotSetUp } from '@/components/tape/states/NotSetUp';
import { BTN_PRIMARY_SM, CHIP, FOCUS, ICON_BTN, ICON_BTN_SM, INPUT, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { clock } from '@/lib/meeting/files';
import { momentHref } from '@/lib/meeting/notes';
import { aiNote, closedLine, QUESTION_MAX, SUGGESTIONS, type AskView, type AssistantPolicy, type AssistantSettings } from '@/lib/meeting/assistant';
import type { AssistantView } from './useAssistant';
import { LastTime } from './LastTime';

/**
 * The assistant beside the call (tracker mtg-live-assistant). Pattern from
 * Zoom AI Companion's in-meeting panel and Google Meet's "Ask Gemini": a side
 * panel where you ask about the meeting so far ("catch me up", "what did Sam
 * say"), answers private to you with an explicit share, suggested questions
 * when it is empty. Hold-to-talk follows walkie-talkie / Discord push-to-talk:
 * press and hold, let go to ask; your room mic is muted while you hold. Cue
 * owns the room, so no bot joins; answers come from the live transcript.
 * Your private "Last time" from meeting memory sits on top (LastTime.tsx).
 */

interface Props { isOpen: boolean; onClose: () => void; runs: boolean; assistant: AssistantView; meetingId: string; sessionId: string }

/**
 * The host's switches, within the workspace's meeting rules (Zoom's locked
 * settings: what an admin decided is shown as decided, not as a control that
 * fails when pressed).
 */
function HostControls({ settings, update, policy }: { settings: AssistantSettings; update: AssistantView['update']; policy?: AssistantPolicy }) {
  const set = (next: Partial<AssistantSettings>) => { void update(next); };
  if (policy === 'off') {
    return <p className="mx-4 mt-3 rounded-[16px] border-[1.5px] border-[#E3E5E8] bg-white p-3 text-[14px] text-[#4A4E55]" data-testid="assistant-policy-off">An admin turned the assistant off for meetings in this workspace.</p>;
  }
  return (
    <div className="mx-4 mt-3 space-y-3 rounded-[16px] border-[1.5px] border-[#E3E5E8] bg-white p-3" data-testid="assistant-host-controls">
      <label className="flex items-center justify-between gap-3 text-[14px] font-medium">
        Assistant in this meeting
        <button type="button" role="switch" aria-checked={settings.enabled} onClick={() => set({ enabled: !settings.enabled })} data-testid="assistant-toggle"
          className={`relative h-6 w-11 rounded-full border-[1.5px] border-black transition-colors ${settings.enabled ? 'bg-[#C7F000]' : 'bg-white'} ${FOCUS}`}>
          <span aria-hidden className={`absolute left-0 top-0.5 h-4 w-4 rounded-full bg-black transition-transform ${settings.enabled ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
        </button>
      </label>
      {settings.enabled && policy === 'host' && <p className="text-[13px] text-[#4A4E55]">Only the host may ask in this workspace.</p>}
      {settings.enabled && policy !== 'host' && (
        <div className="flex items-center justify-between gap-3 text-[14px]">
          <span>Who can ask</span>
          <div role="radiogroup" aria-label="Who can ask" className={SEGMENTED}>
            {(['host', 'everyone'] as const).map((w) => (
              <button key={w} type="button" role="radio" aria-checked={settings.who === w} onClick={() => set({ who: w })} className={SEGMENT} data-testid={`assistant-who-${w}`}>
                {w === 'host' ? 'Host only' : 'Everyone'}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Items({ a, meetingId }: { a: AskView; meetingId: string }) {
  return (
    <>
      {a.items.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {a.items.map((i, k) => (
            <li key={`${i.lineId ?? 'x'}-${k}`} className="grid grid-cols-[44px_minmax(0,1fr)] gap-2 text-[14px]">
              <span className="tabular-nums text-[#4A4E55]">{typeof i.startMs === 'number' ? clock(i.startMs) : ''}</span>
              <span>{i.text}{i.owner ? <span className="text-[#4A4E55]"> · {i.owner}{i.due ? `, ${i.due}` : ''}</span> : i.speaker ? <span className="text-[#4A4E55]"> · {i.speaker}</span> : null}</span>
            </li>
          ))}
        </ul>
      )}
      {a.past.length > 0 && (
        <div className="mt-2">
          <p className="text-[12px] font-medium text-[#4A4E55]">From your past meetings</p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {a.past.filter((p) => p.meetingId !== meetingId).map((p) => (
              <li key={`${p.meetingId}-${p.lineId}`}>
                <a href={momentHref(p.meetingId, p.startMs, p.lineId)} target="_blank" rel="noreferrer" title={`${p.speaker}: ${p.text}`}
                  className={`inline-flex rounded-full border-[1.5px] border-[#E3E5E8] px-2.5 py-0.5 text-[13px] hover:border-black ${FOCUS}`}>{p.meeting} · {clock(p.startMs)}</a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

function Answer({ a, meetingId, onShare, onRemove }: { a: AskView; meetingId: string; onShare: () => void; onRemove: () => void }) {
  const note = aiNote(a);
  return (
    <li className="rounded-[16px] border-[1.5px] border-black bg-white p-3" data-testid="assistant-answer">
      <p className="text-[13px] text-[#4A4E55]">{a.via === 'voice' ? 'You said: ' : 'You asked: '}<span className="font-medium text-black">{a.question}</span></p>
      <p className="mt-1.5 whitespace-pre-line text-[15px] leading-relaxed" data-testid="assistant-answer-text">{a.answer}</p>
      <Items a={a} meetingId={meetingId} />
      {note && <p className="mt-2 text-[12px] text-[#4A4E55]">{note}</p>}
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <span className={CHIP}>{a.shared ? 'Shared to chat' : 'Only you can see this'}</span>
        <span className="flex items-center gap-1.5">
          {!a.shared && (
            <button type="button" onClick={onShare} className={`inline-flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`} data-testid="assistant-share">
              <Share2 size={13} aria-hidden /> Share to chat
            </button>
          )}
          <button type="button" onClick={onRemove} aria-label="Delete this answer" className={ICON_BTN_SM}><Trash2 size={14} aria-hidden /></button>
        </span>
      </div>
    </li>
  );
}

function useFollow(count: number) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [count]);
  return box;
}

function HoldToTalk({ a }: { a: AssistantView }) {
  const down = () => { void a.hold(); };
  const up = () => { if (a.holding) void a.release(); };
  const key = (e: KeyboardEvent<HTMLButtonElement>, press: boolean) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    e.preventDefault();
    if (press && !e.repeat) down(); else if (!press) up();
  };
  return (
    <button type="button" aria-label={a.holding ? 'Listening. Let go to ask' : 'Hold to ask by voice'} aria-pressed={a.holding} data-testid="assistant-voice"
      disabled={a.busy !== null} onPointerDown={down} onPointerUp={up} onPointerLeave={up} onPointerCancel={up}
      onKeyDown={(e) => key(e, true)} onKeyUp={(e) => key(e, false)} onContextMenu={(e) => e.preventDefault()}
      className={`${ICON_BTN} touch-none select-none ${a.holding ? '!bg-[#C7F000]' : ''}`}>
      <Mic size={18} aria-hidden />
    </button>
  );
}

function Composer({ a }: { a: AssistantView }) {
  const [q, setQ] = useState('');
  const send = async (text: string) => {
    const t = text.trim();
    if (!t || a.busy) return;
    if (await a.ask(t)) setQ('');
  };
  const submit = (e: FormEvent) => { e.preventDefault(); void send(q); };
  return (
    <div className="border-t-[1.5px] border-black px-4 pb-4 pt-3">
      {a.asks.length === 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {SUGGESTIONS.map((s) => (
            <button key={s} type="button" onClick={() => void send(s)} disabled={a.busy !== null} className={`rounded-full border-[1.5px] border-[#E3E5E8] bg-white px-3 py-1 text-[13px] hover:border-black ${FOCUS}`}>{s}</button>
          ))}
        </div>
      )}
      {a.holding && <p role="status" className="mb-2 text-[13px] font-medium">Listening. Your mic is muted to the room. Let go to ask.</p>}
      {a.busy && <p role="status" className="mb-2 text-[13px] text-[#4A4E55]">{a.busy === 'voice' ? 'Listening back and answering…' : 'Answering…'}</p>}
      {a.error && <p role="status" className="mb-2 text-[13px] text-[#4A4E55]" data-testid="assistant-error">{a.error}</p>}
      <form onSubmit={submit} className="flex items-center gap-2">
        <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={QUESTION_MAX} placeholder="Ask about this meeting" aria-label="Ask the assistant"
          data-testid="assistant-input" className={`${INPUT} min-w-0 flex-1`} />
        <HoldToTalk a={a} />
        <button type="submit" disabled={!q.trim() || a.busy !== null} className={BTN_PRIMARY_SM} aria-label="Ask" data-testid="assistant-ask"><Send size={14} aria-hidden /></button>
      </form>
    </div>
  );
}

export function AssistantPanel({ isOpen, onClose, runs, assistant: a, meetingId, sessionId }: Props) {
  const box = useFollow(a.asks.length);
  const closed = closedLine(a);
  return (
    <Sheet
      open={isOpen} onClose={onClose} side="right" docked
      header={
        <div className="flex flex-shrink-0 items-center justify-between border-b-[1.5px] border-black px-4 py-3.5">
          <h2 id="cue-sheet-title" className="font-tape-display text-[18px] font-medium text-black">Assistant</h2>
          <button type="button" onClick={onClose} aria-label="Close assistant" className={`grid h-8 w-8 place-items-center rounded-full text-black hover:bg-[#F6F7F8] max-sm:h-11 max-sm:w-11 ${FOCUS}`}>
            <X className="h-4 w-4" />
          </button>
        </div>
      }
      bodyClassName="relative flex min-h-0 flex-1 flex-col"
    >
      {runs && a.loaded && <HostControls settings={a.settings} update={a.update} policy={a.policy} />}
      {isOpen && <LastTime sessionId={sessionId} />}
      <p className="mx-4 mt-3 text-[13px] text-[#4A4E55]">Answers come from this meeting&apos;s live transcript so far and your past meetings. Only you see them unless you share one.</p>
      {a.loaded && a.aiWriting === false && (
        <p className="mx-4 mt-2 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[13px] text-[#4A4E55]" data-testid="assistant-ai-policy-off">AI writing is off for meetings in this workspace. Keyword search and action items so far still work from the live transcript.</p>
      )}
      {a.loaded && !a.aiAvailable && a.aiWriting !== false && (
        <NotSetUp testId="assistant-ai-off" what="AI answers" plural fallback="Keyword search and action items so far still work from the live transcript." className="mx-4 mt-2 rounded-[12px] bg-[#F6F7F8] px-3 py-2 text-[13px] text-[#4A4E55]" />
      )}
      <div ref={box} aria-live="polite" aria-label="Assistant answers" className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        <ol className="space-y-3">
          {a.asks.map((x) => <Answer key={x.id} a={x} meetingId={meetingId} onShare={() => a.share(x.id)} onRemove={() => a.remove(x.id)} />)}
        </ol>
      </div>
      {a.loaded && (closed
        ? <p role="status" className="border-t-[1.5px] border-black px-4 py-4 text-[14px] text-[#4A4E55]" data-testid="assistant-closed">{closed}</p>
        : <Composer a={a} />)}
    </Sheet>
  );
}
