'use client';

import { useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHECKBOX, FOCUS, TAP, INPUT, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { draftReady, type InteractAction, type PollKind } from '@/lib/studio/interact';

/**
 * Writing a poll (Slido's and Zoom's poll editor, cut down): the kind, the
 * question, the answers, and two switches (quiz with right answers; whether
 * voters see results). Saved as a draft the crew launch when ready, so polls
 * can be written before the show.
 */

const KINDS: ReadonlyArray<{ id: PollKind; label: string }> = [
  { id: 'single', label: 'One answer' },
  { id: 'multi', label: 'Several' },
  { id: 'words', label: 'Word cloud' },
];

const MAX_OPTIONS = 10;

function Toggle({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-[12px] px-1 py-1">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className={`${CHECKBOX} mt-1`} />
      <span className="min-w-0"><span className="block text-[14px] font-medium">{label}</span><span className="block text-[12px] text-[#4A4E55]">{hint}</span></span>
    </label>
  );
}

function OptionRow({ i, value, quiz, right, onText, onRight, onRemove }: { i: number; value: string; quiz: boolean; right: boolean; onText: (v: string) => void; onRight: () => void; onRemove?: () => void }) {
  return (
    <div className="flex items-center gap-2">
      {quiz && (
        <button type="button" aria-label={`Answer ${i + 1} is right`} aria-pressed={right} onClick={onRight}
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border-[1.5px] border-black ${right ? 'bg-[#C7F000]' : 'bg-white'} ${FOCUS}`}>
          {right && <Check size={16} aria-hidden="true" />}
        </button>
      )}
      <input aria-label={`Answer ${i + 1}`} value={value} maxLength={80} onChange={(e) => onText(e.target.value)} placeholder={`Answer ${i + 1}`} className={`${INPUT} flex-1`} />
      {onRemove && <button type="button" aria-label={`Remove answer ${i + 1}`} onClick={onRemove} className={`grid h-9 w-9 shrink-0 place-items-center rounded-full hover:bg-[#F6F7F8] ${TAP} ${FOCUS}`}><X size={16} aria-hidden="true" /></button>}
    </div>
  );
}

export function PollComposer({ onCreate, onCancel }: { onCreate: (draft: Extract<InteractAction, { type: 'poll:create' }>['draft']) => Promise<boolean>; onCancel: () => void }) {
  const [kind, setKind] = useState<PollKind>('single');
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [quiz, setQuiz] = useState(false);
  const [correct, setCorrect] = useState<number[]>([]);
  const [showResults, setShowResults] = useState(true);
  const [busy, setBusy] = useState(false);
  const words = kind === 'words';
  const ready = draftReady(kind, question, options, quiz && !words, correct);

  const markRight = (i: number) => setCorrect((cur) => (kind === 'single' ? [i] : cur.includes(i) ? cur.filter((x) => x !== i) : [...cur, i]));
  const remove = (i: number) => {
    setOptions((cur) => cur.filter((_, j) => j !== i));
    setCorrect((cur) => cur.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)));
  };
  const save = async () => {
    setBusy(true);
    const kept = options.map((o, i) => ({ o: o.trim(), i })).filter((x) => x.o);
    const draft = {
      kind, question: question.trim(), options: words ? [] : kept.map((x) => x.o),
      quiz: quiz && !words, correct: quiz && !words ? kept.flatMap((x, j) => (correct.includes(x.i) ? [j] : [])) : [], showResults,
    };
    const ok = await onCreate(draft);
    setBusy(false);
    if (ok) onCancel();
  };

  return (
    <section aria-label="New poll" className="space-y-3 rounded-[20px] border-[1.5px] border-black bg-white p-4">
      <div role="radiogroup" aria-label="Kind of poll" className={SEGMENTED}>
        {KINDS.map((k) => (
          <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} onClick={() => { setKind(k.id); setCorrect([]); }} className={`${SEGMENT} flex-1 px-2 text-[13px]`}>{k.label}</button>
        ))}
      </div>
      <textarea aria-label="Question" value={question} maxLength={200} rows={2} onChange={(e) => setQuestion(e.target.value)} placeholder={words ? 'One word to describe today?' : 'What should we cover next?'} className={`${INPUT} resize-none`} />
      {!words && (
        <div className="space-y-2">
          {options.map((o, i) => (
            <OptionRow key={i} i={i} value={o} quiz={quiz} right={correct.includes(i)} onText={(v) => setOptions((cur) => cur.map((x, j) => (j === i ? v : x)))} onRight={() => markRight(i)} onRemove={options.length > 2 ? () => remove(i) : undefined} />
          ))}
          {options.length < MAX_OPTIONS && (
            <button type="button" onClick={() => setOptions((cur) => [...cur, ''])} className={`${BTN_SECONDARY} w-full`}><Plus size={15} aria-hidden="true" /> Add an answer</button>
          )}
        </div>
      )}
      {!words && <Toggle label="Quiz" hint={quiz ? 'Tap the circle next to the right answer. Scores go on a leaderboard.' : 'Mark right answers and keep score.'} on={quiz} onChange={(v) => { setQuiz(v); setCorrect([]); }} />}
      <Toggle label="Voters see results" hint="After they vote. Everyone sees them when the poll closes." on={showResults} onChange={setShowResults} />
      <div className="flex gap-2">
        <button type="button" onClick={onCancel} className={`${BTN_SECONDARY} flex-1`}>Cancel</button>
        <button type="button" disabled={!ready || busy} onClick={() => void save()} className={`${BTN_PRIMARY_SM} flex-1`}>{busy ? 'Saving' : 'Save poll'}</button>
      </div>
    </section>
  );
}
