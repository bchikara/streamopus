'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, CornerDownRight, Lock, Pencil, RotateCcw, Trash2 } from 'lucide-react';
import { draw } from '@/lib/review/annotations';
import { timecode } from '@/lib/edit/timeline';
import { REMOVED_LABEL } from '@/lib/review/anchors';
import { segments } from '@/lib/review/mentions';
import type { Person, ReviewComment, ShownThread } from '@/lib/review/types';
import { FOCUS, SEGMENT, SEGMENTED } from '../ui';
import { CommentComposer } from './CommentComposer';

/**
 * The list of review threads, in the order they play (Frame.io's comment
 * list): the time chip jumps the player there, replies sit under their
 * thread, and resolving a thread folds it away (Figma: Open / Resolved / All).
 * Threads whose moment was cut stay listed with "On a removed part" and no
 * jump, so nothing a reviewer wrote is ever lost to an edit.
 */

export interface ThreadActions {
  reply: (parentId: string, body: string) => Promise<boolean>;
  resolve: (id: string, resolved: boolean) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

type Filter = 'open' | 'resolved' | 'all';

const ago = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
};

function Body({ text, people }: { text: string; people: ReadonlyArray<Person> }) {
  return (
    <p className="whitespace-pre-wrap break-words text-[14px] leading-snug text-black">
      {segments(text, people).map((s, i) => (s.mention ? <span key={i} data-testid="comment-mention" className="rounded bg-[#C7F000]/60 px-0.5 font-medium">{s.text}</span> : <span key={i}>{s.text}</span>))}
    </p>
  );
}

function Line({ c, people, onRemove }: { c: ReviewComment; people: ReadonlyArray<Person>; onRemove: () => void }) {
  const tag = c.author.kind === 'owner' ? 'Owner' : c.author.kind === 'reviewer' ? 'Guest' : null;
  return (
    <div className="group/line">
      <p className="flex items-center gap-1.5 text-[12px] text-[#6B6F76]">
        <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-black bg-white text-[10px] font-bold text-black" aria-hidden>{c.author.name.charAt(0).toUpperCase()}</span>
        <span className="font-semibold text-black">{c.author.name}</span>
        {tag && <span className="rounded-full bg-[#F1F2F4] px-1.5 text-[11px]">{tag}</span>}
        {c.internal && !c.parentId && <span data-testid="comment-internal" title="Team only: not shown on review links" className="inline-flex items-center gap-0.5 rounded-full bg-black px-1.5 text-[11px] font-medium text-white"><Lock size={9} aria-hidden /> Team only</span>}
        <span>{ago(c.createdAt)}{c.editedAt ? ' · edited' : ''}</span>
        {c.canDelete && <button type="button" onClick={onRemove} aria-label="Delete this comment" title="Delete" className={`ml-auto grid h-6 w-6 place-items-center rounded-full opacity-0 hover:bg-[#F1F2F4] focus-visible:opacity-100 group-hover/line:opacity-100 ${FOCUS}`}><Trash2 size={12} aria-hidden /></button>}
      </p>
      <div className="mt-1 pl-[26px]"><Body text={c.body} people={people} /></div>
    </div>
  );
}

function Thread({ t, people, canComment, actions, onSeek, focused }: { t: ShownThread; people: ReadonlyArray<Person>; canComment: boolean; actions: ThreadActions; onSeek: (sec: number) => void; focused: boolean }) {
  const [replying, setReplying] = useState(false);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => { if (focused) ref.current?.scrollIntoView({ block: 'nearest' }); }, [focused]);
  const r = t.root;
  return (
    <li ref={ref} data-testid="comment-thread" data-comment={r.id} data-resolved={r.resolved ? 'true' : 'false'} data-state={t.state}
      className={`rounded-[14px] border bg-white p-3 ${focused ? 'border-black shadow-[0_3px_0_0_#000]' : 'border-[#E3E5E8]'} ${r.resolved ? 'opacity-70' : ''}`}>
      <div className="mb-1.5 flex items-center gap-2">
        {t.time !== null
          ? <button type="button" data-testid="comment-jump" onClick={() => { onSeek(t.time as number); draw.show(r.shapes); }} title={r.shapes?.length ? 'Jump the player here and show the drawing' : 'Jump the player here'} className={`rounded-full bg-black px-2 py-0.5 text-[12px] font-semibold tabular-nums text-white hover:bg-[#2B2E33] ${FOCUS}`}>{timecode(t.time)}{t.end !== null ? ` – ${timecode(t.end)}` : ''}</button>
          : <span data-testid="comment-removed" className="rounded-full bg-[#F1F2F4] px-2 py-0.5 text-[12px] font-medium text-[#4A4E55]">{REMOVED_LABEL[t.state === 'media-removed' ? 'media-removed' : 'cut']}</span>}
        {r.shapes?.length ? <span data-testid="comment-has-drawing" title="Has a drawing on the frame" className="inline-flex items-center text-[#4A4E55]"><Pencil size={12} aria-label="Has a drawing" /></span> : null}
        {r.resolved && <span className="text-[12px] text-[#4A4E55]">Resolved{r.resolvedBy ? ` by ${r.resolvedBy}` : ''}</span>}
        {r.canResolve && (
          <button type="button" data-testid="comment-resolve" onClick={() => void actions.resolve(r.id, !r.resolved)} className={`ml-auto inline-flex items-center gap-1 rounded-full px-2 py-1 text-[12px] font-medium ring-1 ring-[#E3E5E8] hover:ring-black ${FOCUS}`}>
            {r.resolved ? <><RotateCcw size={12} aria-hidden /> Reopen</> : <><Check size={12} aria-hidden /> Resolve</>}
          </button>
        )}
      </div>
      <Line c={r} people={people} onRemove={() => void actions.remove(r.id)} />
      {t.replies.length > 0 && <ul className="mt-2 space-y-2 border-l-2 border-[#E3E5E8] pl-3">{t.replies.map((c) => <li key={c.id} data-testid="comment-reply"><Line c={c} people={people} onRemove={() => void actions.remove(c.id)} /></li>)}</ul>}
      {canComment && !replying && <button type="button" data-testid="comment-reply-open" onClick={() => setReplying(true)} className={`mt-2 inline-flex items-center gap-1 rounded-full px-2 py-1 text-[12px] font-medium text-[#4A4E55] hover:bg-[#F1F2F4] hover:text-black ${FOCUS}`}><CornerDownRight size={12} aria-hidden /> Reply</button>}
      {canComment && replying && (
        <div className="mt-2"><CommentComposer people={people} placeholder="Reply" autoFocus testId="reply-box" onCancel={() => setReplying(false)}
          onSend={async (body) => { const ok = await actions.reply(r.id, body); if (ok) setReplying(false); return ok; }} /></div>
      )}
    </li>
  );
}

export function CommentThreads({ threads, people, canComment, actions, onSeek, focus }: { threads: ShownThread[]; people: ReadonlyArray<Person>; canComment: boolean; actions: ThreadActions; onSeek: (sec: number) => void; focus?: string | null }) {
  const [filter, setFilter] = useState<Filter>('open');
  const open = threads.filter((t) => !t.root.resolved).length;
  const shown = threads.filter((t) => filter === 'all' || (filter === 'open') === !t.root.resolved || t.root.id === focus);
  const pick = (f: Filter, label: string) => <button type="button" role="radio" aria-checked={filter === f} onClick={() => setFilter(f)} className={`${SEGMENT} px-3 py-1 text-[13px]`}>{label}</button>;
  return (
    <div>
      <div role="radiogroup" aria-label="Show threads" className={`${SEGMENTED} mb-3 w-fit`}>
        {pick('open', `Open${open ? ` (${open})` : ''}`)}{pick('resolved', 'Resolved')}{pick('all', 'All')}
      </div>
      {shown.length === 0
        ? <p data-testid="comments-empty" className="px-1 py-6 text-center text-[14px] text-[#6B6F76]">{threads.length === 0 ? 'No comments yet. Pause where something needs a change and write it down.' : filter === 'open' ? 'Every thread is resolved.' : 'Nothing here.'}</p>
        : <ul className="space-y-2" aria-label="Comments">{shown.map((t) => <Thread key={t.root.id} t={t} people={people} canComment={canComment} actions={actions} onSeek={onSeek} focused={t.root.id === focus} />)}</ul>}
    </div>
  );
}
