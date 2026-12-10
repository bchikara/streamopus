'use client';

import { useState } from 'react';
import { Sparkles, Undo2 } from 'lucide-react';
import { EXAMPLES, lengthLabel } from '@/lib/edit/assist';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, INPUT } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { ProposalCard } from './ProposalCard';
import { useAssist, type Applied, type AssistState } from './useAssist';

/**
 * "Ask the editor" (gap-ai-edit-assistant): type what you want, Cue proposes
 * edits, you choose which to apply.
 *
 * Patterns borrowed (research 2026-12-10):
 * - Descript Underlord: a side panel beside the editor with suggested asks;
 *   every action it takes is an ordinary, undoable edit.
 * - Riverside Co-Creator: proposals in a panel next to the timeline, the
 *   creator confirms.
 * - Cursor / GitHub Copilot "apply diff": nothing is written until accepted;
 *   each change is a hunk with its own keep/leave tick, plus Accept all.
 * Creators distrust AI that edits on its own (reports/Creator tool user
 * needs.md: "fixes ONE small thing, creates 3-5 more problems"), so nothing
 * here edits silently: every change is previewed on the timeline (red hatch)
 * and in the words (struck through), with why, and Apply is one undo step.
 * Rejected: auto-apply, a chat transcript, a blocking dialog.
 */

export const ASSIST_PANEL = 'assist';

function AppliedLine({ applied, onUndo }: { applied: Applied; onUndo: () => void }) {
  const parts = [
    applied.cuts ? `${applied.cuts} ${applied.cuts === 1 ? 'cut' : 'cuts'} (${lengthLabel(applied.seconds)} removed)` : '',
    applied.clipIds.length ? `${applied.clipIds.length} ${applied.clipIds.length === 1 ? 'clip' : 'clips'} made (in Clips for review)` : '',
    applied.chapters ? `${applied.chapters} chapters set` : '',
  ].filter(Boolean);
  if (!parts.length) return null;
  return (
    <div role="status" data-testid="assist-applied" className="flex items-center gap-2 rounded-[14px] border-[1.5px] border-black bg-white p-3 text-[13px]">
      <p className="min-w-0 flex-1">{applied.undone ? 'Taken back.' : `Applied: ${parts.join(', ')}.`}</p>
      {!applied.undone && <button type="button" onClick={onUndo} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}><Undo2 size={13} aria-hidden /> Undo</button>}
    </div>
  );
}

function Results({ editor, s }: { editor: Editor; s: AssistState }) {
  const a = s.answer;
  if (!a) return null;
  const picked = a.proposals.filter((p) => s.chosen.has(p.id)).map((p) => p.id);
  return (
    <section aria-label="Suggestions" className="grid gap-2">
      <p className="text-[12px] text-[#4A4E55]">
        {a.proposals.length ? `${a.proposals.length} ${a.proposals.length === 1 ? 'suggestion' : 'suggestions'} from ${a.source === 'ai' ? 'AI' : 'Cue\'s rules'}. Nothing changes until you apply.` : ''}
        {a.note ? <span data-testid="assist-note" className="block">{a.note}</span> : null}
      </p>
      {a.proposals.length > 0 && (
        <>
          <ul className="grid gap-2">{a.proposals.map((p) => <ProposalCard key={p.id} editor={editor} p={p} on={s.chosen.has(p.id)} onToggle={() => s.toggle(p.id)} onFocus={s.setFocus} />)}</ul>
          <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 bg-[#F7F8F9] py-2">
            <button type="button" onClick={s.skip} className={`${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`}>Skip</button>
            {picked.length !== a.proposals.length && <button type="button" disabled={s.busy} onClick={() => void s.apply(a.proposals.map((p) => p.id))} className={`${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`}>Apply all</button>}
            <button type="button" disabled={s.busy || picked.length === 0} onClick={() => void s.apply(picked)} className={BTN_PRIMARY_SM}>
              {picked.length === a.proposals.length ? `Apply all (${picked.length})` : `Apply ${picked.length}`}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export function AssistPanel({ editor }: { editor: Editor }) {
  const s = useAssist(editor);
  const [text, setText] = useState('');
  const send = (prompt: string) => { const t = prompt.trim(); if (t && s.status !== 'asking') void s.ask(t); };
  return (
    <div data-testid="assist-panel" className="grid gap-3 p-3">
      <div>
        <h2 className="flex items-center gap-1.5 text-[14px] font-semibold"><Sparkles size={15} aria-hidden /> Ask the editor</h2>
        <p className="mt-0.5 text-[12px] text-[#4A4E55]">Cue suggests the changes; you choose which to apply.</p>
      </div>
      <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="grid gap-2">
        <label htmlFor="assist-prompt" className="sr-only">What should change?</label>
        <textarea id="assist-prompt" value={text} rows={2} maxLength={300} placeholder="Tighten this, cut the first 2 minutes, make a 60 s clip about pricing..."
          onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(text); } }}
          className={`${INPUT} resize-none !text-[13px]`} />
        <div className="flex justify-end"><button type="submit" disabled={!text.trim() || s.status === 'asking'} className={BTN_PRIMARY_SM}>{s.status === 'asking' ? 'Looking...' : 'Ask'}</button></div>
      </form>
      {s.status === 'idle' && !s.applied && (
        <div className="flex flex-wrap gap-1.5" aria-label="Examples">
          {EXAMPLES.map((ex) => <button key={ex} type="button" onClick={() => { setText(ex); send(ex); }} className={`rounded-full border border-[#C9CDD2] bg-white px-2.5 py-1 text-[12px] hover:border-black ${FOCUS}`}>{ex}</button>)}
        </div>
      )}
      {s.status === 'asking' && (
        <div aria-live="polite" aria-busy className="grid gap-2">
          <span className="sr-only">Reading the transcript</span>
          {[0, 1].map((k) => <div key={k} className="h-20 animate-pulse rounded-[14px] bg-[#ECEDEF]" />)}
        </div>
      )}
      {s.status === 'failed' && s.message && <p role="alert" className="text-[13px]">{s.message}</p>}
      {s.status === 'idle' && s.message && <p role="status" className="text-[13px] text-[#4A4E55]">{s.message}</p>}
      {s.applied && <AppliedLine applied={s.applied} onUndo={() => void s.undoAll()} />}
      {s.status === 'ready' && <Results editor={editor} s={s} />}
    </div>
  );
}
