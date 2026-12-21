'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronLeft, Loader2, Sparkles } from 'lucide-react';
import { BTN_SECONDARY, FOCUS, FOCUS_INSET } from '../ui';
import { getMood, MOOD_LABEL, MOOD_ORDER, percents, readMoodWithAi, type MoodScope, type MoodView, type SentimentCounts } from '@/lib/engage/sentimentApi';
import { shortAgo } from '@/lib/engage/inbox';
import { platformName } from '@/lib/engage/platforms';

/**
 * Comment mood (ana-seo-sentiment). Sprout Social's sentiment pattern: one
 * stacked bar for the set with its counts written under it (colour is never
 * the only cue), a one-line verdict only when there are enough comments, a
 * drill-down from all posts to a show to a post, and open questions pulled
 * out as a to-do that opens the comment in the inbox. "Read with AI" is
 * explicit and per press (the plan's AI allowance), never automatic.
 * Negative is a calm magenta, not red: red is kept for real failures.
 */

const COLOR: Record<string, string> = { positive: '#2F9E6E', neutral: '#C9CDD2', question: '#257DE0', negative: '#D6457B' };

export function MoodBar({ counts, label }: { counts: SentimentCounts; label: string }) {
  const pct = percents(counts);
  if (!counts.total) return <p className="text-[14px] text-[#6B6F76]">No comments yet.</p>;
  return (
    <div>
      <div role="img" aria-label={`${label}: ${MOOD_ORDER.map((k) => `${MOOD_LABEL[k]} ${counts[k]}`).join(', ')}`} className="flex h-3 w-full overflow-hidden rounded-full bg-[#F6F7F8]">
        {MOOD_ORDER.map((k) => (counts[k] ? <span key={k} style={{ width: `${(counts[k] / counts.total) * 100}%`, background: COLOR[k] }} /> : null))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-[#4A4E55]" data-testid="mood-counts">
        {MOOD_ORDER.map((k) => (
          <li key={k} data-mood={k} className="flex items-center gap-1.5"><span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: COLOR[k] }} />{MOOD_LABEL[k]} <span className="tabular-nums font-medium text-black">{counts[k]}</span>{counts.total ? <span className="tabular-nums">({pct[k]}%)</span> : null}</li>
        ))}
      </ul>
    </div>
  );
}

function useMood(scope: MoodScope) {
  const [view, setView] = useState<MoodView | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    const r = await getMood(scope);
    if (r.ok) { setView(r.value); setError(''); } else setError(r.message);
  }, [scope]);
  useEffect(() => { void load(); }, [load]);
  return { view, error, load };
}

export function SentimentPanel({ onOpenComment }: { onOpenComment: (id: string) => void }) {
  const [trail, setTrail] = useState<Array<{ scope: MoodScope; title: string }>>([{ scope: { kind: 'all' }, title: 'All posts' }]);
  const scope = trail[trail.length - 1].scope;
  const { view, error, load } = useMood(scope);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [showQuestions, setShowQuestions] = useState(false);

  const readAi = async () => {
    setBusy(true); setNote('');
    const r = await readMoodWithAi(scope);
    setBusy(false);
    setNote(r.ok ? (r.value.read ? `Read ${r.value.read} comment${r.value.read === 1 ? '' : 's'} with AI${r.value.left ? `; ${r.value.left} more to go` : ''}.` : 'Every comment here is already read with AI.') : r.message);
    if (r.ok) void load();
  };
  const into = (id: string, title: string) => {
    if (scope.kind === 'post') return;
    setTrail((t) => [...t, { scope: { kind: scope.kind === 'all' ? 'show' : 'post', id }, title }]);
  };

  if (error && !view) return <p role="alert" className="text-[14px] text-[#C42A14]">{error}</p>;
  if (!view) return <div className="h-[92px] animate-pulse rounded-[20px] bg-[#F6F7F8]" aria-label="Loading the comment mood" />;
  if (scope.kind === 'all' && view.counts.total === 0) return null;

  return (
    <section aria-label="Comment mood" data-testid="mood-panel" className="rounded-[20px] border border-[#E3E5E8] bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        {trail.length > 1 && <button type="button" onClick={() => setTrail((t) => t.slice(0, -1))} aria-label="Back" className={`grid h-8 w-8 place-items-center rounded-full hover:bg-[#F6F7F8] ${FOCUS}`}><ChevronLeft size={18} aria-hidden /></button>}
        <h2 className="mr-auto text-[16px] font-semibold"><span className="text-[#6B6F76]">Mood: </span><span data-testid="mood-title">{view.title}</span></h2>
        {view.ai && view.read.rules > 0 && <button type="button" onClick={() => { void readAi(); }} disabled={busy} className={BTN_SECONDARY} data-testid="mood-read-ai">{busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Sparkles size={15} aria-hidden />}Read with AI</button>}
      </div>
      <p className="mt-1 text-[14px] text-[#4A4E55]" data-testid="mood-line">{view.mood} <span className="text-[#6B6F76]">{view.read.ai ? `${view.read.ai} read with AI, ${view.read.rules} by word lists.` : 'Read by word lists.'}</span></p>
      <div className="mt-3"><MoodBar counts={view.counts} label={`Comment mood for ${view.title}`} /></div>
      {note && <p role="status" className="mt-2 text-[13px] text-[#4A4E55]">{note}</p>}
      {view.questions.length > 0 && (
        <div className="mt-4">
          <button type="button" aria-expanded={showQuestions} onClick={() => setShowQuestions((v) => !v)} data-testid="mood-questions-toggle" className={`text-[14px] font-medium underline-offset-2 hover:underline ${FOCUS}`}>
            Questions to answer ({view.questions.length})
          </button>
          {showQuestions && (
            <ul className="mt-2 tape-list divide-y divide-[#E3E5E8] rounded-[14px] border border-[#E3E5E8]" data-testid="mood-questions">
              {view.questions.map((q) => (
                <li key={q.id}>
                  <button type="button" onClick={() => onOpenComment(q.id)} className={`block w-full px-3 py-2 text-left hover:bg-[#FAFAFB] ${FOCUS_INSET}`}>
                    <span className="line-clamp-2 text-[14px]">{q.text}</span>
                    <span className="mt-0.5 block truncate text-[12px] text-[#6B6F76]">{q.author} · {platformName(q.platform)} · {shortAgo(q.writtenAt)}{q.post ? ` · ${q.post.title}` : ''}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {view.groups.length > 0 && (
        <ul className="mt-4 space-y-3" aria-label={scope.kind === 'all' ? 'By show' : 'By post'} data-testid="mood-groups">
          {view.groups.slice(0, 8).map((g) => (
            <li key={g.id}>
              <button type="button" onClick={() => into(g.id, g.title)} disabled={g.id === 'none'} data-testid="mood-group" className={`block w-full rounded-[12px] p-2 text-left hover:bg-[#FAFAFB] disabled:hover:bg-transparent ${FOCUS}`}>
                <span className="flex items-center justify-between gap-3 text-[14px]"><span className="truncate font-medium">{g.title}</span><span className="shrink-0 text-[#6B6F76]">{g.counts.total} comment{g.counts.total === 1 ? '' : 's'}</span></span>
                <span className="mt-1.5 flex h-2 w-full overflow-hidden rounded-full bg-[#F6F7F8]" aria-hidden>
                  {MOOD_ORDER.map((k) => (g.counts[k] ? <span key={k} style={{ width: `${(g.counts[k] / g.counts.total) * 100}%`, background: COLOR[k] }} /> : null))}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
