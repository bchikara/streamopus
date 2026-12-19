'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, History } from 'lucide-react';
import { CHIP, FOCUS } from '@/components/tape/ui';
import { dueLabel, momentHref } from '@/lib/meeting/notes';
import { briefOpen, headline, type Brief } from '@/lib/meeting/memory';
import { fetchSessionMemory, saveSessionMemory } from '@/lib/meeting/memoryApi';

/**
 * "Last time" at the top of the Assistant panel (tracker mtg-memory). Pattern
 * from Granola's previous-meetings-with-these-people beside the meeting you
 * are in: the context waits in your own side panel, one sentence first and
 * the open items under it, never a pop-up over the call. Built only from your
 * memory and shown only to you. The switch under it is your own "remember
 * this meeting"; it changes nothing for anyone else.
 */

interface State { signedIn: boolean; enabled: boolean; remembered: boolean; brief: Brief | null }

function useLastTime(sessionId: string) {
  const [s, setS] = useState<State | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void fetchSessionMemory(sessionId).then((r) => {
      if (!alive || !r.ok || !r.body) return;
      const b = r.body;
      setS({ signedIn: Boolean(b.signedIn), enabled: Boolean(b.enabled), remembered: Boolean(b.remembered), brief: b.brief ?? null });
    });
    return () => { alive = false; };
  }, [sessionId]);
  const setRemembered = useCallback(async (remember: boolean) => {
    setProblem(null);
    setS((prev) => (prev ? { ...prev, remembered: remember } : prev));
    const r = await saveSessionMemory(sessionId, remember);
    if (!r.ok) {
      setProblem(r.body?.message ?? 'Could not change that. Try again.');
      setS((prev) => (prev ? { ...prev, remembered: !remember } : prev));
    }
  }, [sessionId]);
  return { s, problem, setRemembered };
}

function BriefBody({ brief }: { brief: Brief }) {
  const open = briefOpen(brief);
  const facts = brief.people.flatMap((p) => p.facts).slice(0, 3);
  return (
    <div className="mt-2 space-y-2 text-[14px]">
      <p className="leading-relaxed" data-testid="last-time-headline">{headline(brief)}</p>
      {open.length > 0 && (
        <ul className="space-y-1" aria-label="Open items">
          {open.map((i) => (
            <li key={i.id} className="flex gap-2">
              <span className="w-12 shrink-0 font-medium">{i.who}</span>
              <span className="min-w-0">
                {i.meetingId ? <a href={momentHref(i.meetingId, i.startMs, i.lineId)} target="_blank" rel="noreferrer" className={`rounded hover:underline ${FOCUS}`}>{i.text}</a> : i.text}
                {i.due && <span className="text-[#4A4E55]"> · due {dueLabel(i.due)}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {facts.length > 0 && <ul className="space-y-1 text-[13px] text-[#4A4E55]">{facts.map((f) => <li key={f.id}>{f.text}</li>)}</ul>}
    </div>
  );
}

export function LastTime({ sessionId }: { sessionId: string }) {
  const { s, problem, setRemembered } = useLastTime(sessionId);
  const [open, setOpen] = useState(true);
  if (!s || !s.signedIn) return null;
  return (
    <div className="mx-4 mt-3 rounded-[16px] border-[1.5px] border-[#E3E5E8] bg-white p-3" data-testid="last-time">
      {s.brief && (
        <>
          <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className={`flex w-full items-center justify-between gap-2 rounded text-left ${FOCUS}`}>
            <span className="flex items-center gap-1.5 text-[14px] font-medium"><History size={15} aria-hidden /> Last time</span>
            <span className="flex items-center gap-2"><span className={CHIP}>Only you</span><ChevronDown size={16} aria-hidden className={open ? 'rotate-180' : ''} /></span>
          </button>
          {open && <BriefBody brief={s.brief} />}
        </>
      )}
      {s.enabled
        ? (
          <label className={`flex items-center justify-between gap-3 text-[13px] text-[#4A4E55] ${s.brief ? 'mt-3 border-t border-[#E3E5E8] pt-2.5' : ''}`}>
            Remember this meeting for me
            <button type="button" role="switch" aria-checked={s.remembered} onClick={() => void setRemembered(!s.remembered)} data-testid="last-time-remember"
              className={`relative h-6 w-11 shrink-0 rounded-full border-[1.5px] border-black transition-colors ${s.remembered ? 'bg-[#C7F000]' : 'bg-white'} ${FOCUS}`}>
              <span aria-hidden className={`absolute left-0 top-0.5 h-4 w-4 rounded-full bg-black transition-transform ${s.remembered ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
            </button>
          </label>
        )
        : <p className="text-[13px] text-[#4A4E55]">Your meeting memory is off.</p>}
      {problem && <p role="status" className="mt-1 text-[13px] text-[#4A4E55]">{problem}</p>}
    </div>
  );
}
