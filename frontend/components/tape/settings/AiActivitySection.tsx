'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Bot, Loader2, MessageSquareReply, Scissors, Send, Sparkles } from 'lucide-react';
import { loadAiActivity, readableState, undoAiAction, type ActivityKind, type AiEntry, type AiPage } from '@/lib/aiTrust/api';
import { asLoadError, type LoadError } from '@/lib/net/loadError';
import { LoadFailed } from '../states/LoadFailed';
import { LinesSkeleton } from '../states/Skeleton';
import { BTN_SECONDARY, CHIP, FOCUS, LIST_CARD, SEGMENT, SEGMENTED } from '../ui';

const BTN = BTN_SECONDARY;

/**
 * Settings > AI activity (ux-ai-trust): every action an AI worker took in
 * this workspace. GitHub's audit log and Linear's agent activity: one list,
 * who did what, who approved it, a link to the thing itself. Notion AI's
 * undo: the reverse action sits on the line it reverses, with an inline
 * "Are you sure" for the one that cannot be taken back (deleting a post on
 * the platform), never a modal. Viewers read it without undo buttons.
 */

const KINDS: Array<[ActivityKind | '', string]> = [['', 'Everything'], ['clips', 'Clips'], ['posts', 'Posts'], ['replies', 'Replies'], ['edits', 'Edits']];
const ICON = { Clipper: Scissors, Publisher: Send, Engager: MessageSquareReply, Editor: Sparkles } as const;

function UndoButton({ entry, onDone }: { entry: AiEntry; onDone: (message: string) => void }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!entry.undo) return null;
  const { action, target, label } = entry.undo;
  const run = async () => {
    setBusy(true); setError('');
    try { onDone(await undoAiAction(action, target)); } catch (e) { setError(asLoadError(e).message || 'Could not undo it. Try again.'); } finally { setBusy(false); setSure(false); }
  };
  const permanent = action === 'delete';
  return (
    <div className="flex flex-wrap items-center gap-2">
      {permanent && sure ? (
        <>
          <span className="text-[13px] text-[#4A4E55]">This removes it from the platform for good.</span>
          <button type="button" disabled={busy} onClick={() => void run()} className={`${BTN} !border-[#FF3B1F] !text-[#C42A14]`} data-testid={`ai-undo-confirm-${target}`}>{busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}Yes, delete</button>
          <button type="button" onClick={() => setSure(false)} className={BTN}>Keep it</button>
        </>
      ) : (
        <button type="button" disabled={busy} onClick={() => (permanent ? setSure(true) : void run())} className={BTN} data-testid={`ai-undo-${target}`}>
          {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : null}{label}
        </button>
      )}
      {error && <p role="alert" className="w-full text-[13px] font-medium text-[#C42A14]">{error}</p>}
    </div>
  );
}

function EntryRow({ entry, onDone }: { entry: AiEntry; onDone: (message: string) => void }) {
  const Icon = ICON[entry.worker] ?? Bot;
  const when = new Date(entry.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <li className="flex gap-4 px-5 py-4" data-testid="ai-entry" data-entry={entry.id}>
      <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#F6F7F8]" aria-hidden><Icon size={16} /></span>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-[13px] text-[#6B6F76]">{entry.worker} · <time dateTime={entry.at}>{when}</time></p>
        <p className="text-[15px] font-medium">{entry.title}</p>
        {entry.detail && <p className="text-[14px] text-[#4A4E55]">{entry.detail}</p>}
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className={CHIP} data-testid="ai-entry-state">{readableState(entry.state)}</span>
          {entry.approvedBy && <span className="text-[#4A4E55]">Approved by: <span className="font-medium text-black">{entry.approvedBy}</span></span>}
        </div>
        {entry.undoNote && <p className="text-[13px] text-[#6B6F76]">{entry.undoNote}</p>}
        <div className="flex flex-wrap items-center gap-3 pt-1">
          {entry.link && (entry.link.external
            ? <a href={entry.link.href} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1 rounded text-[14px] font-medium underline underline-offset-2 ${FOCUS}`}>{entry.link.label}<ArrowUpRight size={14} aria-hidden /></a>
            : <Link href={entry.link.href} className={`rounded text-[14px] font-medium underline underline-offset-2 ${FOCUS}`}>{entry.link.label}</Link>)}
          <UndoButton entry={entry} onDone={onDone} />
        </div>
      </div>
    </li>
  );
}

function useAiPages(kind: ActivityKind | '') {
  const [pages, setPages] = useState<AiPage[]>([]);
  const [error, setError] = useState<LoadError | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async (before: string | null, replace: boolean) => {
    setLoading(true); setError(null);
    try {
      const p = await loadAiActivity(kind, before);
      setPages((cur) => (replace ? [p] : [...cur, p]));
    } catch (e) { setError(asLoadError(e)); } finally { setLoading(false); }
  }, [kind]);
  useEffect(() => { void load(null, true); }, [load]);
  return { pages, error, loading, reload: () => load(null, true), more: (before: string) => load(before, false) };
}

export function AiActivitySection() {
  const [kind, setKind] = useState<ActivityKind | ''>('');
  const [note, setNote] = useState('');
  const { pages, error, loading, reload, more } = useAiPages(kind);
  const entries = pages.flatMap((p) => p.entries);
  const next = pages.at(-1)?.next ?? null;
  const onDone = (message: string) => { setNote(message); void reload(); };
  return (
    <div className="space-y-6">
      <div role="radiogroup" aria-label="Show" className={`inline-flex ${SEGMENTED}`}>
        {KINDS.map(([k, label]) => <button key={label} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={SEGMENT}>{label}</button>)}
      </div>
      <p role="status" aria-live="polite" className="min-h-[1.25rem] text-[14px] font-medium" data-testid="ai-undo-note">{note}</p>
      {error && !entries.length ? <LoadFailed error={error} what="the AI activity" onRetry={() => void reload()} />
        : loading && !entries.length ? <div className="rounded-[20px] border-[1.5px] border-[#E3E5E8] p-5"><LinesSkeleton label="Loading the AI activity" lines={4} /></div>
          : entries.length === 0 ? <p className="rounded-[20px] bg-[#F6F7F8] px-5 py-6 text-[15px] text-[#4A4E55]">Nothing yet. When the Clipper proposes clips, the Publisher drafts a post the Engager drafts a reply, or you apply a suggestion from Ask the editor, it shows here with who approved it.</p>
            : <ul className={LIST_CARD} aria-label="AI activity">{entries.map((e) => <EntryRow key={e.id} entry={e} onDone={onDone} />)}</ul>}
      {next && <button type="button" disabled={loading} onClick={() => void more(next)} className={BTN_SECONDARY}>Show older</button>}
      <p className="text-[13px] text-[#6B6F76]">The AI workers ask first: nothing is posted or sent without approval unless you turn on autopilot for an account. Post drafts are kept 400 days after a decision, reply drafts 30 days.</p>
    </div>
  );
}
