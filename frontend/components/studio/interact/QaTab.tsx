'use client';

import { useState } from 'react';
import { ArrowUp, Check, EyeOff, Pin, PinOff } from 'lucide-react';
import { BTN_PRIMARY_SM, CHIP, FOCUS, INPUT, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { OnAirSwitch } from '@/components/studio/show/ShowCards';
import { isOnAir, plural, type InteractAction, type InteractView, type QuestionView } from '@/lib/studio/interact';
import { ExportButtons } from './ExportButtons';

/**
 * Q&A (Slido Q&A and Zoom webinar Q&A): ask at the bottom of the list, upvote
 * with one tap, the most wanted question rises. The crew moderate in place
 * (Approve / Hide), mark answered, and pin one as "Now answering", which can
 * go on the stream as a lower-third card with the same switch as the Show
 * panel. Filters are Open / Answered, plus Waiting when approval is on.
 */

type Act = (a: InteractAction) => Promise<boolean>;
type Filter = 'open' | 'answered' | 'waiting';

const ICON_BTN = `inline-flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white px-2.5 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`;

function Upvote({ q, act }: { q: QuestionView; act: Act }) {
  const can = !q.mine && q.status === 'approved';
  return (
    <button type="button" aria-label={q.upvoted ? `Remove upvote, ${q.votes}` : `Upvote, ${q.votes}`} aria-pressed={q.upvoted} disabled={!can} onClick={() => void act({ type: 'qa:upvote', id: q.id })}
      className={`flex w-11 shrink-0 flex-col items-center rounded-[12px] border-[1.5px] py-1 text-[13px] font-semibold tabular-nums ${q.upvoted ? 'border-black bg-[#C7F000]' : 'border-black/15 bg-white enabled:hover:border-black'} disabled:opacity-60 ${FOCUS}`}>
      <ArrowUp size={15} aria-hidden="true" />{q.votes}
    </button>
  );
}

function CrewRow({ q, onAir, act }: { q: QuestionView; onAir: boolean; act: Act }) {
  if (q.status === 'pending') {
    return (
      <div className="flex gap-2">
        <button type="button" onClick={() => void act({ type: 'qa:status', id: q.id, status: 'approved' })} className={ICON_BTN}><Check size={13} aria-hidden="true" /> Approve</button>
        <button type="button" onClick={() => void act({ type: 'qa:status', id: q.id, status: 'hidden' })} className={ICON_BTN}><EyeOff size={13} aria-hidden="true" /> Hide</button>
      </div>
    );
  }
  if (q.status === 'hidden') return <button type="button" onClick={() => void act({ type: 'qa:status', id: q.id, status: 'approved' })} className={ICON_BTN}>Show again</button>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={() => void act({ type: 'qa:pin', id: q.pinned ? null : q.id })} className={ICON_BTN}>{q.pinned ? <><PinOff size={13} aria-hidden="true" /> Unpin</> : <><Pin size={13} aria-hidden="true" /> Answer now</>}</button>
      <button type="button" onClick={() => void act({ type: 'qa:answered', id: q.id, answered: !q.answered })} className={ICON_BTN}>{q.answered ? 'Not answered' : <><Check size={13} aria-hidden="true" /> Answered</>}</button>
      <button type="button" onClick={() => void act({ type: 'qa:status', id: q.id, status: 'hidden' })} className={ICON_BTN}><EyeOff size={13} aria-hidden="true" /> Hide</button>
      {q.pinned && <OnAirSwitch label="Show question on stream" on={onAir} onChange={(on) => void act({ type: 'air', target: on ? { kind: 'question', id: q.id } : null })} />}
    </div>
  );
}

function QuestionRow({ q, crew, onAir, act }: { q: QuestionView; crew: boolean; onAir: boolean; act: Act }) {
  return (
    <li className={`space-y-2 rounded-[16px] border-[1.5px] bg-white p-3 ${q.pinned ? 'border-black shadow-[0_3px_0_0_#000]' : 'border-black/10'}`}>
      {q.pinned && <p className="text-[11px] font-semibold uppercase tracking-wide">Now answering</p>}
      <div className="flex gap-3">
        <Upvote q={q} act={act} />
        <div className="min-w-0 flex-1">
          <p className="break-words text-[14px] leading-snug">{q.text}</p>
          <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-[#4A4E55]">
            <span>{q.anonymous ? 'Anonymous' : q.name}{q.mine ? ' (you)' : ''}</span>
            {q.status === 'pending' && <span className={CHIP}>{crew ? 'Waiting for approval' : 'Waiting for the host'}</span>}
            {q.status === 'hidden' && <span className={CHIP}>Hidden</span>}
            {q.answered && <span className={CHIP}>Answered</span>}
          </p>
        </div>
      </div>
      {crew && <CrewRow q={q} onAir={onAir} act={act} />}
    </li>
  );
}

function AskBox({ view, act }: { view: InteractView; act: Act }) {
  const [text, setText] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!view.qa.open) return <p className="rounded-[16px] bg-white p-3 text-[13px] text-[#4A4E55]">Questions are closed right now.</p>;
  const send = async () => {
    setBusy(true);
    if (await act({ type: 'qa:ask', text: text.trim(), anonymous: anonymous && view.qa.anonymous })) setText('');
    setBusy(false);
  };
  return (
    <form className="space-y-2 rounded-[16px] border-[1.5px] border-black bg-white p-3" onSubmit={(e) => { e.preventDefault(); if (text.trim().length >= 3) void send(); }}>
      <textarea aria-label="Your question" value={text} maxLength={300} rows={2} onChange={(e) => setText(e.target.value)} placeholder="Ask a question" className={`${INPUT} resize-none`} />
      <div className="flex items-center gap-2">
        {view.qa.anonymous && <label className="flex items-center gap-2 text-[13px]"><input type="checkbox" checked={anonymous} onChange={(e) => setAnonymous(e.target.checked)} className="h-4 w-4 accent-black" /> Ask anonymously</label>}
        <span className="flex-1" />
        <button type="submit" disabled={busy || text.trim().length < 3} className={BTN_PRIMARY_SM}>Ask</button>
      </div>
      {view.qa.moderate && <p className="text-[12px] text-[#4A4E55]">The host reviews questions before everyone sees them.</p>}
    </form>
  );
}

function Settings({ view, act }: { view: InteractView; act: Act }) {
  const row = (label: string, key: 'open' | 'moderate' | 'anonymous') => (
    <label className="flex items-center justify-between gap-3 py-1.5 text-[14px]">
      {label}
      <input type="checkbox" checked={view.qa[key]} onChange={(e) => void act({ type: 'qa:settings', [key]: e.target.checked })} className="h-4 w-4 accent-black" />
    </label>
  );
  return (
    <details className="rounded-[16px] border-[1.5px] border-black/10 bg-white px-3 py-2">
      <summary className={`cursor-pointer text-[14px] font-medium ${FOCUS}`}>Q&amp;A settings</summary>
      <div className="divide-y divide-[#E3E5E8]">
        {row('Take questions', 'open')}
        {row('Approve questions first', 'moderate')}
        {row('Allow anonymous questions', 'anonymous')}
      </div>
    </details>
  );
}

export function QaTab({ view, crew, sessionId, act }: { view: InteractView; crew: boolean; sessionId: string; act: Act }) {
  const [filter, setFilter] = useState<Filter>('open');
  const waiting = view.questions.filter((q) => q.status === 'pending' && crew).length;
  const filters: Array<{ id: Filter; label: string }> = [
    { id: 'open', label: 'Open' },
    ...(crew && (view.qa.moderate || waiting > 0) ? [{ id: 'waiting' as const, label: `Waiting${waiting ? ` ${waiting}` : ''}` }] : []),
    { id: 'answered', label: 'Answered' },
  ];
  const shown = view.questions.filter((q) => (filter === 'answered' ? q.answered : filter === 'waiting' ? q.status === 'pending' : !q.answered && (q.status !== 'pending' || !crew)));
  return (
    <div className="space-y-3">
      {crew && <Settings view={view} act={act} />}
      <AskBox view={view} act={act} />
      <div role="radiogroup" aria-label="Show questions" className={SEGMENTED}>
        {filters.map((f) => <button key={f.id} type="button" role="radio" aria-checked={filter === f.id} onClick={() => setFilter(f.id)} className={`${SEGMENT} flex-1 px-2 text-[13px]`}>{f.label}</button>)}
      </div>
      {shown.length === 0 ? (
        <p className="px-1 text-[13px] text-[#4A4E55]">{filter === 'answered' ? 'Answered questions land here.' : filter === 'waiting' ? 'Nothing waiting.' : 'No questions yet. They show up here as people ask.'}</p>
      ) : (
        <ul className="space-y-2" aria-label="Questions">
          {shown.map((q) => <QuestionRow key={q.id} q={q} crew={crew} onAir={isOnAir(view, 'question', q.id)} act={act} />)}
        </ul>
      )}
      {crew && (
        <div className="space-y-2 pt-1">
          <p className="px-1 text-[12px] text-[#4A4E55]">{plural(view.questions.length, 'question')} this session.</p>
          <ExportButtons sessionId={sessionId} />
        </div>
      )}
      {!crew && <p className="px-1 text-[12px] text-[#4A4E55]">Upvote the questions you want answered.</p>}
    </div>
  );
}
