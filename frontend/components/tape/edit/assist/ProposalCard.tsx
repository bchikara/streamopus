'use client';

import { Eye, ListOrdered, Scissors, Square, SquareCheckBig } from 'lucide-react';
import { editedSpans, lengthLabel, stamp, type AssistProposal } from '@/lib/edit/assist';
import { FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';

/**
 * One suggestion as a reviewable hunk (Cursor / Copilot: each change on its
 * own, with a tick to keep or leave it): what it does, how much, why, and the
 * transcript before and after. A cut's words are shown struck through in
 * red, which is what the transcript will show once applied; a clip's words
 * are what the clip says. "Show" plays it from where it starts in the edit
 * and draws only this one on the timeline while pointed at.
 */

function summary(p: AssistProposal): string {
  if (p.kind === 'cut') {
    const sec = p.ranges.reduce((s, r) => s + (r.end - r.start), 0);
    return p.ranges.length === 1 ? `Removes ${lengthLabel(sec)} at ${stamp(p.ranges[0].start)}` : `Removes ${lengthLabel(sec)} in ${p.ranges.length} places`;
  }
  if (p.kind === 'clip') return `New clip, ${stamp(p.start)}-${stamp(p.end)} (${lengthLabel(p.end - p.start)})`;
  return `${p.chapters.length} chapters, replacing the take's list`;
}

const KIND_ICON = { cut: Scissors, clip: Square, chapters: ListOrdered } as const;

function BeforeAfter({ p }: { p: AssistProposal }) {
  if (p.kind === 'chapters') {
    return (
      <ol className="mt-2 space-y-0.5 rounded-[10px] bg-[#F6F7F8] px-2.5 py-2 text-[12px]">
        {p.chapters.slice(0, 8).map((c) => <li key={`${c.start}-${c.title}`} className="flex gap-2"><span className="tabular-nums text-[#4A4E55]">{stamp(c.start)}</span><span className="truncate">{c.title}</span></li>)}
        {p.chapters.length > 8 && <li className="text-[#4A4E55]">and {p.chapters.length - 8} more</li>}
      </ol>
    );
  }
  if (!p.quote) return null;
  if (p.kind === 'clip') return <p className="mt-2 rounded-[10px] bg-[#F6F7F8] px-2.5 py-2 text-[12px] leading-snug">&ldquo;{p.quote}&rdquo;</p>;
  return (
    <div className="mt-2 grid gap-1 rounded-[10px] bg-[#F6F7F8] px-2.5 py-2 text-[12px] leading-snug">
      <p><span className="mr-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#4A4E55]">Before</span><span className="text-[#B42318] line-through decoration-[#FF3B1F]">{p.quote}</span></p>
      <p><span className="mr-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#4A4E55]">After</span><span className="text-[#4A4E55]">removed from the edit</span></p>
    </div>
  );
}

/** Where the suggestion starts in the edit now, to play it from there. */
function startOf(editor: Editor, p: AssistProposal): number | null {
  const ranges = p.kind === 'cut' ? p.ranges : p.kind === 'clip' ? [{ start: p.start, end: p.end }] : [];
  const spans = editedSpans(editor.store.doc, ranges);
  return spans.length ? Math.max(0, spans[0].start - 1) : null;
}

export function ProposalCard({ editor, p, on, onToggle, onFocus }: { editor: Editor; p: AssistProposal; on: boolean; onToggle: () => void; onFocus: (id: string | null) => void }) {
  const Icon = KIND_ICON[p.kind];
  const at = startOf(editor, p);
  return (
    <li data-testid="assist-proposal" data-kind={p.kind} onPointerEnter={() => onFocus(p.id)} onPointerLeave={() => onFocus(null)}
      className={`rounded-[14px] border-[1.5px] bg-white p-3 ${on ? 'border-black' : 'border-[#E3E5E8] opacity-70'}`}>
      <div className="flex items-start gap-2">
        <button type="button" role="checkbox" aria-checked={on} aria-label={`Include: ${p.title}`} onClick={onToggle} className={`mt-0.5 shrink-0 rounded ${FOCUS}`}>
          {on ? <SquareCheckBig size={18} aria-hidden /> : <Square size={18} aria-hidden className="text-[#6B6F76]" />}
        </button>
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-[13px] font-semibold"><Icon size={13} aria-hidden className="shrink-0" /><span className="truncate">{p.title}</span></p>
          <p className="mt-0.5 text-[12px] text-[#4A4E55]">{summary(p)}</p>
          {p.why && <p className="mt-1 text-[12px] leading-snug"><span className="font-semibold">Why: </span>{p.why}</p>}
          <BeforeAfter p={p} />
        </div>
        {at !== null && (
          <button type="button" aria-label={`Show: ${p.title}`} title="Play it from just before it starts" onFocus={() => onFocus(p.id)} onBlur={() => onFocus(null)}
            onClick={() => editor.player.seek(at)} className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black ${FOCUS}`}>
            <Eye size={14} aria-hidden />
          </button>
        )}
      </div>
    </li>
  );
}
