'use client';

import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowRight, Search, Sparkles } from 'lucide-react';
import { api } from '@/lib/api';
import { clock } from '@/lib/meeting/files';
import { momentHref } from '@/lib/meeting/notes';
import { NotSetUp } from '../../states/NotSetUp';
import { BTN_PRIMARY_SM, FOCUS } from '../../ui';

/**
 * Ask across past meetings (Fireflies AskFred, Otter's search across
 * conversations, Notion Q&A): one box; the answer, when AI is set up, sits on
 * top with the moments it used; below, every matching line grouped by meeting,
 * each opening the meeting at that exact moment. Only meetings the person
 * hosts, was in, or was shared on are searched (backend
 * controllers/meetingSearchController.ts). Without an AI key the answer is the
 * calm not-set-up line and the moments still work.
 */

interface Hit { lineId: string; startMs: number; speaker: string; text: string }
interface Result { meetingId: string; name: string; startedAt: string; hits: Hit[] }
interface Source { meetingId: string; meeting: string; lineId: string; startMs: number; speaker: string; text: string }
interface Found { q: string; results: Result[]; ai: 'answer' | 'not-set-up' | 'failed' | 'none'; answer?: string; sources?: Source[] }

function Marked({ text, q }: { text: string; q: string }) {
  const terms = q.trim().split(/\s+/).filter((t) => t.length > 2).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!terms.length) return <>{text}</>;
  const parts = text.split(new RegExp(`(${terms.join('|')})`, 'gi'));
  return <>{parts.map((p, i) => (i % 2 ? <mark key={i} className="rounded bg-[#C7F000] px-0.5 text-black">{p}</mark> : <span key={i}>{p}</span>))}</>;
}

async function runSearch(q: string): Promise<Found | null> {
  const r = await api.post<unknown>('/api/meetings/ask', { question: q });
  const b = r as unknown as { results?: Result[]; answer?: string; sources?: Source[]; code?: string };
  if (r.success) return { q, results: b.results ?? [], ai: 'answer', answer: b.answer, sources: b.sources ?? [] };
  if (b.code === 'ai-unavailable' && Array.isArray(b.results)) return { q, results: b.results, ai: 'not-set-up' };
  if (b.code === 'ai-unavailable' || r.status === 502 || r.status === 402) {
    const s = await api.get<unknown>(`/api/meetings/search?q=${encodeURIComponent(q)}`);
    const sb = s as unknown as { results?: Result[] };
    if (s.success) return { q, results: sb.results ?? [], ai: b.code === 'ai-unavailable' ? 'not-set-up' : 'failed' };
  }
  return null;
}

function Answer({ found }: { found: Found }) {
  if (found.ai === 'not-set-up') {
    return <NotSetUp testId="meetings-ask-ai-off" what="AI answers" plural fallback="Matching moments from your meetings are below." className="text-[14px] text-[#4A4E55]" />;
  }
  if (found.ai === 'failed') return <p role="status" className="text-[14px] text-[#4A4E55]">AI did not answer this time. Matching moments are below.</p>;
  if (found.ai !== 'answer' || !found.answer) return null;
  return (
    <div className="rounded-[20px] border-[1.5px] border-black bg-white p-4" data-testid="meetings-ask-answer">
      <p className="flex items-center gap-2 text-[13px] font-semibold"><Sparkles size={14} aria-hidden /> Answer</p>
      <p className="mt-1 text-[15px] leading-relaxed">{found.answer}</p>
      {!!found.sources?.length && (
        <ul className="mt-2 flex flex-wrap gap-2">
          {found.sources.map((s) => (
            <li key={`${s.meetingId}-${s.lineId}`}>
              <Link href={momentHref(s.meetingId, s.startMs, s.lineId)} className={`inline-flex rounded-full border-[1.5px] border-[#E3E5E8] px-2.5 py-0.5 text-[13px] hover:border-black ${FOCUS}`}>
                {s.meeting} · {clock(s.startMs)}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Results({ found }: { found: Found }) {
  if (!found.results.length) return <p className="text-[15px] text-[#4A4E55]" data-testid="meetings-ask-empty">Nothing in your meetings matches “{found.q}”. Try other words.</p>;
  return (
    <ul className="space-y-4" data-testid="meetings-ask-results">
      {found.results.map((r) => (
        <li key={r.meetingId} className="rounded-[20px] border-[1.5px] border-[#E3E5E8] bg-white p-4">
          <p className="flex flex-wrap items-baseline justify-between gap-2">
            <Link href={`/dashboard/library/meeting/${r.meetingId}`} className={`text-[16px] font-semibold hover:underline ${FOCUS}`}>{r.name}</Link>
            <span className="text-[13px] text-[#6B6F76]">{new Date(r.startedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
          </p>
          <ul className="mt-2 space-y-1">
            {r.hits.map((h) => (
              <li key={h.lineId}>
                <Link href={momentHref(r.meetingId, h.startMs, h.lineId)} data-testid="meetings-ask-hit"
                  className={`group grid grid-cols-[56px_minmax(0,1fr)_16px] items-baseline gap-2 rounded-[10px] px-2 py-1.5 -mx-2 hover:bg-[#F6F7F8] ${FOCUS}`}>
                  <span className="tabular-nums text-[13px] text-[#4A4E55]">{clock(h.startMs)}</span>
                  <span className="text-[15px]"><span className="font-semibold">{h.speaker}:</span> <Marked text={h.text} q={found.q} /></span>
                  <ArrowRight size={14} className="text-[#6B6F76] opacity-0 group-hover:opacity-100" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </li>
      ))}
    </ul>
  );
}

export function MeetingsAsk() {
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [failed, setFailed] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const text = q.trim();
    if (!text || busy) return;
    setBusy(true); setFailed(false);
    const r = await runSearch(text);
    setBusy(false);
    if (r) setFound(r); else setFailed(true);
  };
  return (
    <section aria-label="Ask across your meetings" className="mb-8">
      <form onSubmit={(e) => void submit(e)} className="flex max-w-[720px] flex-wrap items-center gap-2">
        <label className="flex min-w-0 flex-1 items-center gap-2 rounded-full border-[1.5px] border-black bg-white px-3 py-2 text-[15px] focus-within:shadow-[0_0_0_3px_#C7F000]">
          <Search size={16} className="text-[#6B6F76]" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={200} placeholder="Ask or search across your meetings, e.g. when is the budget due?"
            aria-label="Ask across your meetings" data-testid="meetings-ask-input" className="w-full min-w-0 bg-transparent outline-none placeholder:text-[#6B6F76]" />
        </label>
        <button type="submit" disabled={busy || !q.trim()} className={BTN_PRIMARY_SM} data-testid="meetings-ask-go">{busy ? 'Searching…' : 'Ask'}</button>
      </form>
      {failed && <p role="status" className="mt-3 text-[14px] text-[#4A4E55]">Could not search right now. Try again.</p>}
      {found && (
        <div className="mt-4 space-y-4">
          <Answer found={found} />
          <Results found={found} />
          <button type="button" onClick={() => { setFound(null); setQ(''); }} className={`text-[13px] text-[#4A4E55] underline underline-offset-2 hover:text-black ${FOCUS}`}>Clear</button>
        </div>
      )}
    </section>
  );
}
