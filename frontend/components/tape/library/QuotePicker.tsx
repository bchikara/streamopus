'use client';

import { useMemo, useState } from 'react';
import { aiRank, clock, type QuoteAi, type QuoteSentence, type QuoteSuggestion } from '@/lib/quotes/quotes';
import { BTN_SECONDARY, CHIP, FOCUS, INPUT, SEGMENT, SEGMENTED } from '../ui';

/**
 * Choosing the line: Cue's suggestions first (scored from the transcript,
 * with the reason each was picked; no score shown, as on the moments list),
 * then "Pick any sentence" over the whole take with a search (Descript's
 * quote picker works from the transcript the same way). AI ranking is an
 * optional pass that says calmly when it is not set up.
 */

export interface PickedLine { startSec: number; endSec: number; text: string; speaker: string }

const ROW = `w-full rounded-[14px] border-[1.5px] border-[#E3E5E8] bg-white p-3 text-left hover:border-black ${FOCUS}`;
const SHOWN = 80;

function Suggestions({ items, onPick }: { items: QuoteSuggestion[]; onPick: (l: PickedLine) => void }) {
  if (!items.length) return <p className="rounded-[14px] bg-[#F6F7F8] p-4 text-[14px] text-[#4A4E55]">No line stands out as a quote in this take. Pick any sentence instead.</p>;
  return (
    <ul className="space-y-2" data-testid="quote-suggestions">
      {items.map((q) => (
        <li key={q.index}>
          <button type="button" className={ROW} onClick={() => onPick({ startSec: q.startSec, endSec: q.endSec, text: q.text, speaker: q.speaker })}>
            <span className="block text-[15px] font-medium leading-snug">{q.text}</span>
            <span className="mt-2 flex flex-wrap items-center gap-1.5 text-[13px] text-[#6B6F76]">
              {q.speaker && <span>{q.speaker} ·</span>}<span>{clock(q.startSec)}</span>
              {q.reasons.map((r) => <span key={r} className={CHIP}>{r}</span>)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function AnySentence({ sentences, onPick }: { sentences: QuoteSentence[]; onPick: (l: PickedLine) => void }) {
  const [query, setQuery] = useState('');
  const found = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (q ? sentences.filter((s) => s.text.toLowerCase().includes(q) || s.speaker.toLowerCase().includes(q)) : sentences).filter((s) => s.words >= 3);
  }, [query, sentences]);
  return (
    <div>
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the transcript" aria-label="Search the transcript" className={INPUT} />
      <ul className="mt-3 max-h-[420px] space-y-1.5 overflow-y-auto pr-1" data-testid="quote-sentences">
        {found.slice(0, SHOWN).map((s) => (
          <li key={s.index}>
            <button type="button" className={`${ROW} !p-2.5`} onClick={() => onPick({ startSec: s.startSec, endSec: s.endSec, text: s.text, speaker: s.speaker })}>
              <span className="mr-2 text-[13px] text-[#6B6F76]">{clock(s.startSec)}{s.speaker ? ` ${s.speaker}` : ''}</span>
              <span className="text-[14px]">{s.text}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-[13px] text-[#6B6F76]">{found.length > SHOWN ? `Showing ${SHOWN} of ${found.length}. Search to narrow it down.` : found.length ? '' : 'No sentence matches.'}</p>
    </div>
  );
}

/** "Rank with AI": calm one-line note while it is not set up (owner adds the key later). */
function AiRank({ ai, recordingId, onRanked }: { ai: QuoteAi; recordingId: string; onRanked: (s: QuoteSuggestion[]) => void }) {
  const [state, setState] = useState<{ busy: boolean; note: string }>({ busy: false, note: '' });
  if (ai.state === 'not-set-up') return <p className="text-[13px] text-[#6B6F76]" data-testid="quote-ai-off">AI ranking is not set up on this server yet. These picks come from the transcript alone.</p>;
  const go = async () => {
    setState({ busy: true, note: '' });
    const r = await aiRank(recordingId);
    if (typeof r === 'string') { setState({ busy: false, note: r }); return; }
    setState({ busy: false, note: 'Ranked by AI.' });
    onRanked(r);
  };
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" onClick={() => { void go(); }} disabled={state.busy} className={BTN_SECONDARY}>{state.busy ? 'Ranking…' : 'Rank with AI'}</button>
      <span className="text-[13px] text-[#6B6F76]" role="status">{state.note}</span>
    </span>
  );
}

interface Props { recordingId: string; suggestions: QuoteSuggestion[]; sentences: QuoteSentence[]; ai: QuoteAi; onPick: (l: PickedLine) => void }

export function QuotePicker({ recordingId, suggestions, sentences, ai, onPick }: Props) {
  const [tab, setTab] = useState<'top' | 'any'>(suggestions.length ? 'top' : 'any');
  const [ranked, setRanked] = useState<QuoteSuggestion[] | null>(null);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Where the line comes from" className={SEGMENTED}>
          <button type="button" role="tab" aria-selected={tab === 'top'} aria-pressed={tab === 'top'} onClick={() => setTab('top')} className={SEGMENT}>Suggested</button>
          <button type="button" role="tab" aria-selected={tab === 'any'} aria-pressed={tab === 'any'} onClick={() => setTab('any')} className={SEGMENT}>Pick any sentence</button>
        </div>
        {tab === 'top' && <AiRank ai={ai} recordingId={recordingId} onRanked={setRanked} />}
      </div>
      {tab === 'top' ? <Suggestions items={ranked ?? suggestions} onPick={onPick} /> : <AnySentence sentences={sentences} onPick={onPick} />}
    </div>
  );
}
