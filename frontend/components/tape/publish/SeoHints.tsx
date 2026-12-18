'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Circle, Loader2, Undo2, Wand2 } from 'lucide-react';
import { BTN_SECONDARY, FOCUS, INPUT } from '../ui';
import type { ComposeSource } from '@/lib/social/socialApi';
import { applyFix, copyOf, fixCopy, scoreCopy, type PlatformInput, type SeoPlatform, type SeoReport } from '@/lib/seo/seo';

/**
 * Search and reach hints under one platform's fields (ana-seo-sentiment).
 * vidIQ / TubeBuddy pattern: a checklist beside the words, each line a pass
 * or a plain tip, re-checked as you type; "Fix it" rewrites the words in
 * place (AI writing when it is set up, Cue's own rules otherwise) and says
 * who wrote it, with Undo. Rejected: a big gamified score dial, blocking
 * Publish on a failing line (these are hints, never rules), a modal.
 */

const DEBOUNCE_MS = 450;

function useReport(platform: SeoPlatform, input: PlatformInput, source: ComposeSource, keyword: string): { report: SeoReport | null; error: string } {
  const [state, setState] = useState<{ report: SeoReport | null; error: string }>({ report: null, error: '' });
  const copy = JSON.stringify(copyOf(platform, input, source, keyword));
  useEffect(() => {
    let live = true;
    const id = window.setTimeout(() => {
      void scoreCopy(JSON.parse(copy)).then((r) => { if (live) setState(r.ok ? { report: r.value, error: '' } : { report: null, error: r.message }); });
    }, DEBOUNCE_MS);
    return () => { live = false; window.clearTimeout(id); };
  }, [copy]);
  return state;
}

function Checklist({ report }: { report: SeoReport }) {
  return (
    <ul className="mt-2 space-y-1.5" data-testid="seo-checks">
      {report.checks.map((c) => (
        <li key={c.id} data-testid="seo-check" data-ok={c.ok ? 'yes' : 'no'} className="flex items-start gap-2 text-[14px]">
          {c.ok ? <Check size={16} className="mt-0.5 shrink-0 text-black" aria-label="Passes" /> : <Circle size={16} className="mt-0.5 shrink-0 text-[#9A9EA5]" aria-label="To do" />}
          <span><span className={c.ok ? 'text-[#4A4E55]' : 'font-medium'}>{c.label}</span>{!c.ok && c.tip ? <span className="block text-[13px] text-[#6B6F76]">{c.tip}</span> : null}</span>
        </li>
      ))}
    </ul>
  );
}

export function SeoHints<T extends PlatformInput>({ platform, input, source, onApply }: { platform: SeoPlatform; input: T; source: ComposeSource; onApply: (next: T) => void }) {
  const [keyword, setKeyword] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ by: 'ai' | 'rules'; note?: string } | null>(null);
  const [problem, setProblem] = useState('');
  const before = useRef<T | null>(null);
  const { report, error } = useReport(platform, input, source, keyword);

  const fix = async () => {
    setBusy(true); setProblem('');
    const r = await fixCopy(copyOf(platform, input, source, keyword), source);
    setBusy(false);
    if (!r.ok) { setProblem(r.message); return; }
    before.current = input;
    onApply(applyFix(platform, input, r.value.fields));
    setDone({ by: r.value.by, note: r.value.note });
    setOpen(true);
  };
  const undo = () => {
    if (before.current) onApply(before.current);
    before.current = null;
    setDone(null);
  };
  const todo = report ? report.total - report.passed : 0;

  return (
    <div className="mt-4 rounded-[14px] border border-[#E3E5E8] bg-white p-3" data-testid="seo-hints">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={`mr-auto flex items-center gap-1.5 rounded-full text-[14px] font-medium ${FOCUS}`}>
          <ChevronDown size={16} className={`transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden />
          Search and reach
          <span data-testid="seo-score" className="font-normal text-[#4A4E55]">{report ? `${report.passed} of ${report.total} done` : error ? '' : 'checking'}</span>
        </button>
        {done && <button type="button" onClick={undo} data-testid="seo-undo" className={BTN_SECONDARY}><Undo2 size={15} aria-hidden />Undo</button>}
        {todo > 0 && <button type="button" onClick={() => { void fix(); }} disabled={busy} data-testid="seo-fix" className={BTN_SECONDARY}>
          {busy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <Wand2 size={15} aria-hidden />}Fix it
        </button>}
      </div>
      {done && (
        <p role="status" data-testid="seo-fixed-by" className="mt-2 text-[13px] text-[#4A4E55]">
          {done.by === 'ai' ? 'Rewritten with AI. Check it reads like you before posting.' : 'Fixed with Cue\'s rules: nothing was made up, only moved, trimmed or added from your own words.'}
          {done.note ? ` ${done.note}` : ''}
        </p>
      )}
      {(problem || error) && <p role="alert" className="mt-2 text-[13px] text-[#C42A14]">{problem || error}</p>}
      {open && report && (
        <>
          <label className="mt-3 block text-[13px] text-[#4A4E55]">
            Focus keyword
            <input value={keyword} placeholder={report.keyword || 'what people search for'} onChange={(e) => setKeyword(e.target.value.slice(0, 60))} className={`mt-1 ${INPUT}`} data-testid="seo-keyword" />
          </label>
          <Checklist report={report} />
        </>
      )}
    </div>
  );
}
