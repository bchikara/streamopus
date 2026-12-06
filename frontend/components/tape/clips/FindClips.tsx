'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, Minus, Plus, Search } from 'lucide-react';
import { BTN_PRIMARY, ICON_BTN_SM, INPUT } from '../ui';
import { findClips, getDirectOptions } from '@/lib/clips/direct';
import { clampForm, FALLBACK_OPTIONS, lengthPresets, type DirectedMoment, type DirectOptions, type DirectRun } from '@/lib/clips/directView';

/**
 * "Find clips": ask for the moments you want instead of only taking Cue's
 * picks. References: Opus Clip ClipAnything (one prompt box, "Find moments
 * where...", clip length chips and how many) and Riverside Magic Clips (the
 * number of clips and their duration). The prompt is optional: empty means
 * "just give me N clips of this length". The search runs in place, with a calm
 * working line, never a modal; results land as their own group above the
 * moments (ClipRuns).
 */

const NUM = 'w-[72px] rounded-[10px] border-[1.5px] border-black bg-white px-2 py-1.5 text-center text-[15px] tabular-nums max-sm:text-[16px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

interface Take { id: string; label: string }

function useOptions(recordingId: string) {
  const [opts, setOpts] = useState<DirectOptions>(FALLBACK_OPTIONS);
  useEffect(() => {
    let live = true;
    void getDirectOptions(recordingId).then((o) => { if (live) setOpts(o); });
    return () => { live = false; };
  }, [recordingId]);
  return opts;
}

function LengthControl({ opts, min, max, setMin, setMax }: { opts: DirectOptions; min: number; max: number; setMin: (v: number) => void; setMax: (v: number) => void }) {
  const presets = lengthPresets(opts.limits);
  return (
    <fieldset className="flex flex-wrap items-center gap-2">
      <legend className="sr-only">Clip length</legend>
      <span className="text-[14px] font-medium">Length</span>
      {presets.map((p) => {
        const on = p.minSec === min && p.maxSec === max;
        return <button key={p.id} type="button" aria-pressed={on} onClick={() => { setMin(p.minSec); setMax(p.maxSec); }} className={`rounded-full border-[1.5px] px-3 py-1 text-[13px] font-medium ${on ? 'border-black bg-black text-white' : 'border-[#C9CDD2] bg-white hover:border-black'}`}>{p.label}</button>;
      })}
      <span className="flex items-center gap-1.5 text-[14px]">
        <input type="number" inputMode="numeric" aria-label="Shortest, in seconds" data-testid="find-clips-min" min={opts.limits.minSec} max={opts.limits.maxSec} value={min} onChange={(e) => setMin(Number(e.target.value))} className={NUM} />
        to
        <input type="number" inputMode="numeric" aria-label="Longest, in seconds" data-testid="find-clips-max" min={opts.limits.minSec} max={opts.limits.maxSec} value={max} onChange={(e) => setMax(Number(e.target.value))} className={NUM} />
        sec
      </span>
    </fieldset>
  );
}

function CountControl({ count, setCount, maxCount }: { count: number; setCount: (v: number) => void; maxCount: number }) {
  return (
    <span className="flex items-center gap-1.5 text-[14px]">
      <span className="font-medium">How many</span>
      <button type="button" aria-label="Fewer clips" disabled={count <= 1} onClick={() => setCount(count - 1)} className={ICON_BTN_SM}><Minus size={14} aria-hidden /></button>
      <input type="number" inputMode="numeric" aria-label="How many clips" data-testid="find-clips-count" min={1} max={maxCount} value={count} onChange={(e) => setCount(Number(e.target.value))} className={NUM} />
      <button type="button" aria-label="More clips" disabled={count >= maxCount} onClick={() => setCount(count + 1)} className={ICON_BTN_SM}><Plus size={14} aria-hidden /></button>
    </span>
  );
}

export function FindClips({ takes, onFound }: { takes: Take[]; onFound: (run: DirectRun, clips: DirectedMoment[]) => void }) {
  const [take, setTake] = useState(takes[0]?.id ?? '');
  const opts = useOptions(take);
  const [prompt, setPrompt] = useState('');
  const [min, setMin] = useState(FALLBACK_OPTIONS.defaults.minSec);
  const [max, setMax] = useState(FALLBACK_OPTIONS.defaults.maxSec);
  const [count, setCount] = useState(FALLBACK_OPTIONS.defaults.count);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  useEffect(() => { setMin(opts.defaults.minSec); setMax(opts.defaults.maxSec); setCount(opts.defaults.count); }, [opts.defaults]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !take) return;
    const f = clampForm({ minSec: min, maxSec: max, count }, opts.limits);
    setMin(f.minSec); setMax(f.maxSec); setCount(f.count);
    setBusy(true); setProblem('');
    const r = await findClips({ recordingId: take, prompt: prompt.slice(0, 200), ...f });
    setBusy(false);
    if (r.ok) onFound(r.value.run, r.value.clips); else setProblem(r.message);
  };
  const asked = prompt.trim();
  return (
    <form onSubmit={(e) => { void submit(e); }} data-testid="find-clips" aria-busy={busy} className="mb-6 space-y-3 rounded-[20px] bg-[#F6F7F8] p-4">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[220px] flex-1">
          <span className="sr-only">What to look for</span>
          <Search size={16} aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#4A4E55]" />
          <input value={prompt} onChange={(e) => setPrompt(e.target.value)} maxLength={200} data-testid="find-clips-prompt" placeholder="Find moments about... (pricing, funny moments, the product demo)" className={`${INPUT} pl-9`} />
        </label>
        {takes.length > 1 && (
          <select aria-label="Take" value={take} onChange={(e) => setTake(e.target.value)} data-testid="find-clips-take" className={`${INPUT} w-auto`}>
            {takes.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
        )}
        <button type="submit" disabled={busy || !take} data-testid="find-clips-submit" className={BTN_PRIMARY}>
          {busy ? <Loader2 size={16} className="animate-spin" aria-hidden /> : null}{busy ? 'Finding clips' : 'Find clips'}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <LengthControl opts={opts} min={min} max={max} setMin={setMin} setMax={setMax} />
        <CountControl count={count} setCount={setCount} maxCount={opts.limits.maxCount} />
      </div>
      <p aria-live="polite" className="text-[14px] text-[#4A4E55]">
        {busy ? `Reading the transcript for ${asked ? `moments about “${asked}”` : 'strong moments'}. This can take up to a minute; you can keep working.` : ''}
      </p>
      {!busy && opts.ai.state === 'not-set-up' && opts.ai.message && <p className="text-[14px] text-[#4A4E55]">{opts.ai.message}</p>}
      {problem && <p role="alert" className="text-[14px] text-[#C42A14]">{problem}</p>}
    </form>
  );
}
