'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, History, Loader2, Sparkles, X } from 'lucide-react';
import { Sheet } from '@/components/cue/Sheet';
import { ASK_CUE_EVENT, JOB_CHIPS, OUT_LINE, openAskCue, panelState, STATE_LINE, usageLine, type AskCueOpen, type PanelState } from '@/lib/agent/view';
import { Portal } from '../Portal';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, FOCUS, ICON_BTN_SM, INPUT } from '../ui';
import { RunHistory } from './RunHistory';
import { RunView } from './RunView';
import { useAskCue, type AskCue } from './useAskCue';

/**
 * "Ask Cue", the in-app agent's side panel (agent-panel-ui; plan in
 * reports/AI agent that operates Cue.md). Descript Underlord and Linear's
 * agent sessions dock beside the work instead of covering it, so this is a
 * non-modal sheet: the page stays usable, Escape closes it. Kapwing Kai shows
 * the cost before it runs, so the box says what a task uses (in tasks left
 * this month, not dollars). While it works: Linear's activity list with Stop. At the
 * end: Riverside's "nothing goes out without your sign-off" review, an
 * approval card per action and Approve all. Opened from ⌘K ("Ask Cue: ..."),
 * the app bar button and the inline jobs ("Turn into posts with Ask Cue" on a
 * recording, "Reply with Ask Cue" in the comments inbox, "Clean up with Ask
 * Cue" on a take; `openAskCue`). Empty, the box offers its jobs as chips
 * (Linear's and Notion AI's suggested actions under the prompt): one press
 * fills the task, Start runs it. One panel per page (mounted by the app bar).
 */

function StateNote({ state }: { state: PanelState }) {
  if (state.kind === 'ready' || state.kind === 'loading') return null;
  const line = state.kind === 'out' ? OUT_LINE[state.why] : STATE_LINE[state.kind];
  const plan = state.kind === 'read-only' || (state.kind === 'out' && state.why !== 'day');
  return (
    <div role="status" className="rounded-[16px] bg-[#F6F7F8] p-3 text-[14px]" data-testid="ask-cue-state" data-state={state.kind}>
      <p>{line}</p>
      {plan && <Link href="/dashboard/settings?s=plan" className={`mt-2 inline-flex ${BTN_SECONDARY}`}>See plans</Link>}
    </div>
  );
}

function Composer({ cue, task, setTask }: { cue: AskCue; task: string; setTask: (t: string) => void }) {
  const state = panelState(cue.usage);
  // Loading lets the person type and press Start (Linear's agent and Superhuman
  // never gate a send on a quota fetch; the server refuses a task that is not
  // allowed and refusalLine says why). Only a known blocking state turns it off.
  const blocked = state.kind !== 'ready' && state.kind !== 'loading';
  const off = blocked;
  const submit = () => { const t = task.trim(); if (t.length >= 3 && !off && !cue.starting) void cue.start(t).then((ok) => { if (ok) setTask(''); }); };
  return (
    <div className="space-y-3">
      <StateNote state={state} />
      {cue.usageError && <p role="alert" className="text-[14px] text-[#B42318]">{cue.usageError}</p>}
      <label className="block text-[14px] font-medium" htmlFor="ask-cue-task">What should Cue do?</label>
      <textarea id="ask-cue-task" data-ask-cue-input value={task} disabled={blocked} rows={4} maxLength={2000} onChange={(e) => { setTask(e.target.value); cue.clearError(); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }}
        placeholder="For example: find the best 5 clips in Episode 12 and schedule one a day" className={`resize-none ${INPUT}`} />
      {!task && !blocked && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Jobs Ask Cue can do" data-testid="ask-cue-jobs">
          {JOB_CHIPS.map((j) => <li key={j.label}><button type="button" onClick={() => setTask(j.task)} className={`rounded-full border border-[#C9CDD2] px-2.5 py-1 text-[13px] hover:border-black ${FOCUS}`}>{j.label}</button></li>)}
        </ul>
      )}
      <p className="flex items-center gap-1.5 text-[13px] text-[#4A4E55]" data-testid="ask-cue-usage" aria-live="polite">
        {state.kind === 'loading' && <Loader2 size={13} className="animate-spin" aria-hidden />}
        {usageLine(cue.usage?.usage ?? null, state)}
      </p>
      {cue.startError && <p role="alert" className="text-[14px] text-[#B42318]" data-testid="ask-cue-error">{cue.startError}</p>}
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13px] text-[#4A4E55]">Nothing is posted or sent until you approve it.</p>
        <button type="button" onClick={submit} disabled={off || cue.starting || task.trim().length < 3} className={BTN_PRIMARY_SM} data-testid="ask-cue-start">
          {cue.starting && <Loader2 size={14} className="animate-spin" aria-hidden />} Start
        </button>
      </div>
    </div>
  );
}

function Header({ view, setView, onClose, cue }: { view: 'task' | 'history'; setView: (v: 'task' | 'history') => void; onClose: () => void; cue: AskCue }) {
  const tasks = panelState(cue.usage);
  // The button pressed goes away with the view; keep focus in the panel (on its heading).
  const show = (v: 'task' | 'history') => { setView(v); setTimeout(() => document.getElementById('ask-cue-title')?.focus(), 0); };
  return (
    <div className="flex flex-shrink-0 items-center justify-between gap-2 border-b border-[#E3E5E8] px-4 py-3">
      <div className="flex min-w-0 items-center gap-2">
        {(view === 'history' || cue.run) && (
          <button type="button" aria-label={view === 'history' ? 'Back' : 'New task'} title={view === 'history' ? 'Back' : 'New task'} onClick={() => { if (view === 'history') show('task'); else { cue.newTask(); setTimeout(() => document.querySelector<HTMLElement>('[data-ask-cue-input]')?.focus(), 0); } }} className={ICON_BTN_SM}><ArrowLeft size={16} aria-hidden /></button>
        )}
        <h2 id="ask-cue-title" tabIndex={-1} className="font-tape-display text-[19px] font-medium outline-none">{view === 'history' ? 'Your tasks' : 'Ask Cue'}</h2>
        {tasks.kind === 'ready' && tasks.tasksLeft !== null && <span className={CHIP} data-testid="ask-cue-left">{tasks.tasksLeft} left</span>}
      </div>
      <div className="flex items-center gap-1.5">
        {view === 'task' && <button type="button" aria-label="Past tasks" title="Past tasks" onClick={() => show('history')} className={ICON_BTN_SM} data-testid="ask-cue-history-open"><History size={16} aria-hidden /></button>}
        <button type="button" aria-label="Close Ask Cue" onClick={onClose} className={ICON_BTN_SM}><X size={16} aria-hidden /></button>
      </div>
    </div>
  );
}

export function AskCuePanel() {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'task' | 'history'>('task');
  const [task, setTask] = useState('');
  const cue = useAskCue(open);
  const root = useRef<HTMLDivElement>(null);
  const startRef = useRef(cue.start);
  useEffect(() => { startRef.current = cue.start; }, [cue.start]);

  useEffect(() => {
    const onOpen = (e: Event) => {
      const d = (e as CustomEvent<AskCueOpen>).detail ?? {};
      setOpen(true);
      setView('task');
      if (d.task) {
        cue.newTask();
        setTask(d.task);
        if (d.start) void startRef.current(d.task).then((ok) => { if (ok) setTask(''); });
      }
      setTimeout(() => (document.querySelector<HTMLElement>('[data-ask-cue-input]:not([disabled])') ?? document.getElementById('ask-cue-title'))?.focus(), 60);
    };
    window.addEventListener(ASK_CUE_EVENT, onOpen);
    return () => window.removeEventListener(ASK_CUE_EVENT, onOpen);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- cue.newTask only clears state

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      const el = e.target as HTMLElement | null;
      if (el === document.body || el?.closest('[data-ask-cue]')) { e.preventDefault(); setOpen(false); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  // Portal: the app bar's backdrop-blur makes it the containing block for fixed children, which clipped this sheet to 64 px.
  return (
    <Portal>
      <Sheet open={open} onClose={() => setOpen(false)} width="w-[440px]" header={<div data-ask-cue><Header view={view} setView={setView} onClose={() => setOpen(false)} cue={cue} /></div>}>
        <div ref={root} data-ask-cue data-testid="ask-cue-panel" aria-labelledby="ask-cue-title" className="space-y-4 p-4">
          {view === 'history'
            ? <RunHistory runs={cue.history} onOpen={(id) => { cue.openRun(id); setView('task'); }} />
            : cue.run
              ? <RunView run={cue.run} stopping={cue.stopping} onStop={() => void cue.stop()} onChanged={() => void cue.reload()} />
              : <Composer cue={cue} task={task} setTask={setTask} />}
        </div>
      </Sheet>
    </Portal>
  );
}

/** The app bar's button: opens the panel. */
export function AskCueButton() {
  return (
    <button type="button" onClick={() => openAskCue()} data-testid="appbar-ask-cue" aria-label="Ask Cue" title="Ask Cue"
      className={`flex items-center gap-1.5 rounded-full border-[1.5px] border-black px-2.5 py-1.5 text-[14px] hover:bg-[#F6F7F8] ${FOCUS}`}>
      <Sparkles size={15} aria-hidden /> <span className="hidden xl:inline">Ask Cue</span>
    </button>
  );
}

