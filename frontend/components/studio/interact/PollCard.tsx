'use client';

import { useState } from 'react';
import { Check, Trash2 } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, FOCUS, TAP, INPUT } from '@/components/tape/ui';
import { OnAirSwitch } from '@/components/studio/show/ShowCards';
import { plural, type InteractAction, type PollResults, type PollView } from '@/lib/studio/interact';

/**
 * One poll. Voters pick and press Vote (Slido: one tap per answer, a clear
 * Vote, the choice stays changeable while open); results are bars that grow
 * in place, never a pop-up over the stage. The crew also get Launch / Close,
 * Delete, and the one-press "Show on stream" switch the Show panel uses.
 */

type Act = (a: InteractAction) => Promise<boolean>;

const STATUS: Record<PollView['status'], string> = { draft: 'Draft', open: 'Live', closed: 'Closed' };

export function ResultBars({ results, quiz, reveal }: { results: PollResults; quiz: boolean; reveal: boolean }) {
  if (results.words.length || (results.options.length === 0)) {
    const max = Math.max(1, ...results.words.map((w) => w.count));
    return (
      <div aria-label="Word cloud" className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-[12px] bg-[#F6F7F8] p-3">
        {results.words.length === 0 && <span className="text-[13px] text-[#4A4E55]">No answers yet.</span>}
        {results.words.map((w, i) => (
          <span key={w.text} style={{ fontSize: `${13 + Math.round((w.count / max) * 11)}px` }} className={i === 0 ? 'font-bold' : 'font-medium'}>{w.text}<span className="ml-0.5 text-[11px] text-[#4A4E55]">{w.count}</span></span>
        ))}
      </div>
    );
  }
  return (
    <ul className="space-y-1.5" aria-label="Results">
      {results.options.map((o) => (
        <li key={o.id} className="relative overflow-hidden rounded-[10px] border-[1.5px] border-black/10 bg-white">
          <div className={`absolute inset-y-0 left-0 transition-[width] duration-500 ${quiz && reveal && o.correct ? 'bg-[#C7F000]' : 'bg-[#E3E5E8]'}`} style={{ width: `${o.pct}%` }} />
          <div className="relative flex items-center justify-between gap-2 px-3 py-2 text-[14px]">
            <span className="flex min-w-0 items-center gap-1.5 truncate">{quiz && reveal && o.correct && <Check size={14} aria-label="Right answer" />}{o.label}</span>
            <span className="shrink-0 tabular-nums text-[#4A4E55]">{o.pct}% · {o.votes}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function VoteForm({ poll, act }: { poll: PollView; act: Act }) {
  const [picked, setPicked] = useState<string[]>(poll.kind === 'words' ? [] : poll.mine ?? []);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const pick = (id: string) => setPicked((cur) => (poll.kind === 'single' ? [id] : cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const choice = poll.kind === 'words' ? text.split(',').map((w) => w.trim()).filter(Boolean).slice(0, 3) : picked;
  const send = async () => {
    setBusy(true);
    if (await act({ type: 'poll:vote', id: poll.id, choice }) && poll.kind === 'words') setText('');
    setBusy(false);
  };
  return (
    <div className="space-y-2">
      {poll.kind === 'words' ? (
        <input aria-label="Your answer" value={text} maxLength={100} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && choice.length) void send(); }} placeholder="A word or two, commas between up to three" className={INPUT} />
      ) : (
        <div role={poll.kind === 'single' ? 'radiogroup' : 'group'} aria-label="Answers" className="space-y-1.5">
          {poll.options.map((o) => {
            const on = picked.includes(o.id);
            return (
              <button key={o.id} type="button" role={poll.kind === 'single' ? 'radio' : 'checkbox'} aria-checked={on} onClick={() => pick(o.id)}
                className={`flex w-full items-center gap-2.5 rounded-[12px] border-[1.5px] px-3 py-2.5 text-left text-[14px] ${on ? 'border-black bg-[#F6F7F8] font-medium' : 'border-black/15 bg-white hover:border-black'} ${FOCUS}`}>
                <span className={`grid h-5 w-5 shrink-0 place-items-center border-[1.5px] border-black ${poll.kind === 'single' ? 'rounded-full' : 'rounded-[6px]'} ${on ? 'bg-[#C7F000]' : 'bg-white'}`}>{on && <Check size={12} aria-hidden="true" />}</span>
                {o.label}
              </button>
            );
          })}
        </div>
      )}
      <button type="button" disabled={busy || choice.length === 0} onClick={() => void send()} className={`${BTN_PRIMARY_SM} w-full`}>{poll.mine ? 'Change my vote' : 'Vote'}</button>
      {poll.mine && <p className="text-[12px] text-[#4A4E55]">Your vote is in{poll.kind === 'words' ? `: ${poll.mine.join(', ')}` : ''}. You can change it until the poll closes.</p>}
    </div>
  );
}

function CrewControls({ poll, onAir, act }: { poll: PollView; onAir: boolean; act: Act }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-[#E3E5E8] pt-3">
      {poll.status !== 'open'
        ? <button type="button" onClick={() => void act({ type: 'poll:launch', id: poll.id })} className={BTN_PRIMARY_SM}>{poll.status === 'draft' ? 'Launch' : 'Reopen'}</button>
        : <button type="button" onClick={() => void act({ type: 'poll:close', id: poll.id })} className={BTN_SECONDARY}>Close poll</button>}
      {poll.status !== 'draft' && <OnAirSwitch label="Show poll on stream" on={onAir} onChange={(on) => void act({ type: 'air', target: on ? { kind: 'poll', id: poll.id } : null })} />}
      <span className="flex-1" />
      {confirm ? (
        <span className="flex items-center gap-1.5 text-[13px]">Delete?
          <button type="button" onClick={() => setConfirm(false)} className={BTN_SECONDARY}>Keep</button>
          <button type="button" onClick={() => void act({ type: 'poll:delete', id: poll.id })} className={`rounded-full border-2 border-black bg-[#FF3B1F] px-3 py-1.5 text-[13px] font-semibold text-white ${FOCUS}`}>Delete</button>
        </span>
      ) : (
        <button type="button" aria-label="Delete poll" onClick={() => setConfirm(true)} className={`grid h-9 w-9 place-items-center rounded-full hover:bg-[#F6F7F8] ${TAP} ${FOCUS}`}><Trash2 size={16} aria-hidden="true" /></button>
      )}
    </div>
  );
}

export function PollCard({ poll, crew, onAir, act }: { poll: PollView; crew: boolean; onAir: boolean; act: Act }) {
  const kind = poll.kind === 'words' ? 'Word cloud' : poll.kind === 'multi' ? 'Several answers' : 'One answer';
  return (
    <section aria-label={`Poll: ${poll.question}`} className={`space-y-3 rounded-[20px] border-[1.5px] bg-white p-4 ${poll.status === 'open' ? 'border-black shadow-[0_3px_0_0_#000]' : 'border-black/20'}`}>
      <div className="flex items-center gap-2">
        <span className={poll.status === 'open' ? 'rounded-full bg-black px-2.5 py-0.5 text-[12px] font-semibold text-[#C7F000]' : CHIP}>{STATUS[poll.status]}</span>
        <span className="text-[12px] text-[#4A4E55]">{kind}{poll.quiz ? ' · Quiz' : ''}</span>
        {onAir && <span className="ml-auto rounded-full border-[1.5px] border-black px-2 py-0.5 text-[11px] font-semibold">On stream</span>}
      </div>
      <h3 className="font-tape-display text-[17px] font-medium leading-snug">{poll.question}</h3>
      {poll.status === 'open' && <VoteForm key={`${poll.id}:${poll.mine?.join('|') ?? ''}`} poll={poll} act={act} />}
      {poll.status === 'draft' && poll.kind !== 'words' && <ul className="space-y-1 text-[14px] text-[#4A4E55]">{poll.options.map((o) => <li key={o.id}>{o.label}</li>)}</ul>}
      {poll.results && poll.status !== 'draft' && (
        <div className="space-y-1.5">
          <ResultBars results={poll.results} quiz={poll.quiz} reveal={crew || poll.status === 'closed'} />
          <p className="text-[12px] tabular-nums text-[#4A4E55]">{plural(poll.results.voters, 'vote')}</p>
        </div>
      )}
      {!poll.results && poll.status === 'open' && poll.mine && <p className="text-[12px] text-[#4A4E55]">Results show when the poll closes.</p>}
      {crew && <CrewControls poll={poll} onAir={onAir} act={act} />}
    </section>
  );
}
