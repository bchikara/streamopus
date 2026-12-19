'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2, Sparkles } from 'lucide-react';
import { api } from '@/lib/api';
import {
  LABEL_NAMES, basisLine, chatLine, labelsIn, readBasis, readMoments, whyChips,
  type MomentAi, type MomentFilter, type MomentLabel, type MomentSort, type MomentView, type ScoreBasis,
} from '@/lib/clips/moments';
import { NotSetUp } from '../states/NotSetUp';
import { BTN_SECONDARY, FOCUS } from '../ui';

/**
 * Moment labels and scores on clip candidates (tracker viral-llm-scoring).
 * Reference: Opus Clip shows each clip's score with a category and "why this
 * clip"; Linear's filter pills narrow a triage list without leaving it. Here
 * a label chip sits on each card, the list filters by label and sorts by
 * score or time, and the AI pass is one button. Without a key the labels
 * come from the transcript, drawn as plain outlined chips with the reason
 * marked "From the transcript", never presented as AI.
 *
 * The score (tracker clip-score-learns): creators distrust virality numbers
 * that bunch at 80-99 and ignore what happened after posting. YouTube
 * Studio's answer is to compare a video with the channel's own typical
 * performance; Opus Clip's "why this clip" names the reasons. So every card
 * shows one calibrated number (about 50 = a typical suggestion), the chips
 * that moved it, and one line under the list saying what it is based on:
 * Cue's starting weights, or "N of your past clips" once results are in.
 */

/** The moments of these takes (labels, scores, reasons), the AI state, and the AI pass. */
export function useMoments(takeIds: ReadonlyArray<string>) {
  const keyOf = takeIds.join(',');
  const [moments, setMoments] = useState<Record<string, MomentView>>({});
  const [ai, setAi] = useState<MomentAi | null>(null);
  const [basis, setBasis] = useState<ScoreBasis | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    if (!keyOf) return;
    let live = true;
    void Promise.all(keyOf.split(',').map((id) => api.get(`/api/clips/moments?recordingId=${id}`))).then((answers) => {
      if (!live) return;
      const merged: Record<string, MomentView> = {};
      for (const r of answers) {
        if (r.success === false) continue;
        Object.assign(merged, readMoments((r as { moments?: unknown }).moments));
        const b = readBasis((r as { basis?: unknown }).basis);
        if (b) setBasis(b);
        const state = (r as { ai?: MomentAi }).ai;
        if (state) setAi(state);
      }
      setMoments(merged);
    });
    return () => { live = false; };
  }, [keyOf]);

  const scoreWithAi = useCallback(async () => {
    setBusy(true); setNote('');
    let scored = 0;
    let failed = false;
    for (const id of keyOf.split(',').filter(Boolean)) {
      const r = await api.post('/api/clips/moments/score', { recordingId: id });
      const body = r as { moments?: unknown; scored?: number; ai?: MomentAi; status?: number; message?: string };
      if (r.success === false) {
        if (body.ai) setAi(body.ai);
        if (body.status !== 503) setNote(body.message ?? 'Could not score these moments. Try again.');
        failed = true;
        break;
      }
      scored += body.scored ?? 0;
      setMoments((m) => ({ ...m, ...readMoments(body.moments) }));
    }
    setBusy(false);
    if (!failed && !scored) setNote('Already scored. Nothing changed since.');
  }, [keyOf]);

  return { moments, ai, basis, busy, note, scoreWithAi };
}

/** The clip score as a small pill: the number, with what it means for a screen reader and on hover. */
export function ScorePill({ view, fallback }: { view?: MomentView; fallback?: number }) {
  const score = view?.score ?? fallback;
  if (typeof score !== 'number') return null;
  const tone = score >= 75 ? 'bg-[#C7F000]' : 'bg-[#F6F7F8]';
  return (
    <span data-testid="moment-score" title="Clip score out of 100. About 50 is a typical suggestion." aria-label={`Clip score ${score} out of 100`}
      className={`rounded-full px-2 py-0.5 text-[12px] font-semibold tabular-nums text-black ring-1 ring-[#E3E5E8] ${tone}`}>{score}</span>
  );
}

export function MomentChip({ view }: { view?: MomentView }) {
  if (!view?.label) return null;
  const name = LABEL_NAMES[view.label];
  return view.source === 'ai' ? (
    <span data-testid="moment-label" data-source="ai" className="inline-flex items-center gap-1 rounded-full border-[1.5px] border-black bg-[#C7F000] px-2 py-0.5 text-[12px] font-semibold text-black">
      {name}<span className="text-[11px] font-medium">· AI</span>
    </span>
  ) : (
    <span data-testid="moment-label" data-source="transcript" title="From the transcript, not AI" className="inline-flex items-center rounded-full bg-white px-2 py-0.5 text-[12px] font-medium text-[#4A4E55] ring-1 ring-[#C9CDD2]">
      {name}<span className="sr-only"> (from the transcript, not AI)</span>
    </span>
  );
}

/** The AI reason and hook, or the transcript label's reason marked as such. */
export function MomentReason({ view }: { view?: MomentView }) {
  if (!view?.reason && !view?.hook) return null;
  if (view.source === 'transcript') return <p className="mt-1 text-[13px] text-[#6B6F76]" data-testid="moment-reason">From the transcript: {view.reason}.</p>;
  return (
    <div className="mt-1 space-y-0.5 text-[14px]">
      {view.reason && <p className="text-[#4A4E55]" data-testid="moment-reason">{view.reason}</p>}
      {view.hook && <p data-testid="moment-hook"><span className="text-[#6B6F76]">Hook: </span><span className="font-medium">{view.hook}</span></p>}
    </div>
  );
}

const pill = (on: boolean) => `rounded-full px-3 py-1 text-[13px] font-medium ${on ? 'bg-black text-white' : 'bg-white text-black ring-1 ring-[#C9CDD2] hover:ring-black'} ${FOCUS}`;

/**
 * Why a moment was picked, in one short muted line that never pushes the
 * clip or its Keep down: the top two reasons and a "Why?" disclosure.
 * Opus Clip's review card shows the score and a one-line reason with the
 * full breakdown a click away; Riverside's Magic Clips keep the player and
 * Keep in view and leave explanation secondary. Inside the disclosure: every
 * reason, the label's reason or the AI's read and hook, what the scores are
 * based on, and the calm "AI moment scoring is coming soon" line.
 */
export function MomentWhy({ view, reasons, basis, ai, fallback }: {
  view?: MomentView; reasons?: ReadonlyArray<string>; basis?: ScoreBasis | null; ai?: MomentAi | null;
  /** Older moments without chips: a plain sentence. */
  fallback?: string;
}) {
  const chips = whyChips(view, reasons, 6);
  const head = chips.length ? chips.slice(0, 2).join(', ') : fallback ?? '';
  const more = chips.length > 2 || Boolean(view?.reason || view?.hook || view?.chat) || Boolean(basis) || ai?.state === 'not-set-up';
  if (!head && !more) return null;
  return (
    <details data-testid="moment-why" className="group mt-1 text-[13px] text-[#6B6F76]" onClick={(e) => e.stopPropagation()}>
      <summary className={`flex cursor-pointer list-none items-center gap-1.5 truncate rounded ${FOCUS} [&::-webkit-details-marker]:hidden`}>
        <span className="truncate">{head ? `Picked for ${head}` : 'Why this moment'}</span>
        {more && <span className="shrink-0 font-medium text-black underline underline-offset-2 group-open:no-underline">Why?</span>}
      </summary>
      <div className="mt-1.5 space-y-1.5 rounded-[12px] bg-[#F6F7F8] p-3 text-[13px] text-[#4A4E55]" data-testid="moment-why-detail">
        {chips.length > 0 && (
          <span className="flex flex-wrap gap-1.5" data-testid="moment-reasons">
            {chips.map((r) => <span key={r} className="rounded-full bg-white px-2 py-0.5 text-[12px] font-medium text-[#4A4E55] ring-1 ring-[#E3E5E8]">{r}</span>)}
          </span>
        )}
        <MomentReason view={view} />
        {view?.chat && <p data-testid="moment-chat">{chatLine(view.chat)}</p>}
        {basis && <p data-testid="score-basis" data-learned={basis.learned ? 'yes' : 'no'}>{basisLine(basis)}{basis.notes.length > 0 && ` ${basis.notes.join('. ')}.`}</p>}
        {ai?.state === 'not-set-up' && <NotSetUp testId="moments-ai-off" what="AI moment scoring" fallback="Labels come from the transcript and the order is Cue's own pick." className="text-[13px] text-[#4A4E55]" />}
      </div>
    </details>
  );
}

interface BarProps {
  /** In a narrow sheet: only the filters, sort and AI button; the basis and not-set-up lines live in each moment's "Why?". */
  compact?: boolean;
  basis?: ScoreBasis | null;
  ids: ReadonlyArray<string>;
  moments: Readonly<Record<string, MomentView>>;
  filter: MomentFilter; onFilter: (f: MomentFilter) => void;
  sort: MomentSort; onSort: (s: MomentSort) => void;
  ai: MomentAi | null; busy: boolean; note: string; onScore: () => void;
}

/** Filter by label, sort by score or time, and the AI pass (or the calm not-set-up line). */
export function MomentBar({ ids, moments, filter, onFilter, sort, onSort, ai, busy, note, onScore, basis, compact }: BarProps) {
  const labels = useMemo(() => labelsIn(ids, moments), [ids, moments]);
  const anyAi = ids.some((id) => moments[id]?.source === 'ai');
  return (
    <div className="space-y-2" data-testid="moment-bar">
      <div className="flex flex-wrap items-center gap-1.5">
        {labels.length > 0 && (
          <div role="group" aria-label="Show moments" className="flex flex-wrap gap-1.5" data-testid="moment-filter">
            <button type="button" aria-pressed={filter === 'all'} onClick={() => onFilter('all')} className={pill(filter === 'all')}>All</button>
            {labels.map(({ label, count }) => (
              <button key={label} type="button" aria-pressed={filter === label} onClick={() => onFilter(filter === label ? 'all' : label as MomentLabel)} className={pill(filter === label)}>
                {LABEL_NAMES[label]} <span className="tabular-nums opacity-70">{count}</span>
              </button>
            ))}
          </div>
        )}
        <label className="ml-auto flex items-center gap-1.5 text-[13px] text-[#4A4E55]">
          Sort
          <select value={sort} onChange={(e) => onSort(e.target.value === 'time' ? 'time' : 'score')} className={`rounded-full border-[1.5px] border-black bg-white px-2 py-1 text-[13px] text-black ${FOCUS}`}>
            <option value="score">Best score</option>
            <option value="time">In order</option>
          </select>
        </label>
      </div>
      {basis && !compact && (
        <p className="text-[13px] text-[#4A4E55]" data-testid="score-basis" data-learned={basis.learned ? 'yes' : 'no'}>
          {basisLine(basis)}{basis.notes.length > 0 && <span className="text-[#6B6F76]"> {basis.notes.join('. ')}.</span>}
        </p>
      )}
      {ai?.state === 'not-set-up' && !compact && <NotSetUp testId="moments-ai-off" what="AI moment scoring" fallback="Labels come from the transcript and the order is Cue's own pick." className="text-[13px] text-[#4A4E55]" />}
      {ai?.state === 'ready' && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={onScore} disabled={busy} className={BTN_SECONDARY} data-testid="moments-score-ai">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />} {anyAi ? 'Score again with AI' : 'Score with AI'}
          </button>
          {note && <span role="status" className="text-[13px] text-[#4A4E55]">{note}</span>}
        </div>
      )}
    </div>
  );
}
