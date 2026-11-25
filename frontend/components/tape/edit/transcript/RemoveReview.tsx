'use client';

import { useMemo, useState } from 'react';
import { Play } from 'lucide-react';
import type { TextWord, WordMap } from '@/lib/edit/text';
import { isOut, type FindMatch } from '@/lib/edit/textFind';
import { context } from '@/lib/edit/textSearch';
import { timecode } from '@/lib/edit/timeline';
import { SOURCE_STRIDE } from '@/lib/edit/doc';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS } from '@/components/tape/ui';

/**
 * The review before Remove all: every match in its sentence, each one
 * playable and ticked, so a "you know" that carries meaning can be kept.
 * Pattern: Descript's filler-word review and Gmail's bulk select (everything
 * ticked, untick what to keep, one button with the count); the same list as
 * Clean up (SuggestionGroup.tsx). Removing is one undo step. Matches already
 * cut are listed struck through and not counted.
 */

interface Props {
  query: string;
  matches: ReadonlyArray<FindMatch>;
  words: ReadonlyArray<TextWord>;
  map: WordMap;
  onPlay: (sourceSec: number) => void;
  onRemove: (chosen: FindMatch[]) => boolean;
  onClose: () => void;
}

export function RemoveReview({ query, matches, words, map, onPlay, onRemove, onClose }: Props) {
  const out = useMemo(() => matches.map((m) => isOut(map, m)), [matches, map]);
  const [skip, setSkip] = useState<ReadonlySet<number>>(() => new Set());
  const chosen = matches.filter((_, i) => !out[i] && !skip.has(i));
  const toggle = (i: number) => setSkip((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  return (
    <section aria-label="Review before removing" data-testid="transcript-remove-review" className="min-h-0 flex-1 overflow-y-auto">
      <div className="space-y-2 border-b border-[#E3E5E8] p-3">
        <p className="text-[14px] font-semibold">Remove “{query.trim()}” from the edit</p>
        <p className="text-[13px] text-[#4A4E55]">Untick any you want to keep. The words stay in the text, struck through, and can be restored.</p>
        <div className="flex items-center gap-2">
          <button type="button" className={BTN_PRIMARY_SM} disabled={chosen.length === 0} onClick={() => { if (onRemove(chosen)) onClose(); }} data-testid="transcript-remove-confirm">
            Remove {chosen.length}
          </button>
          <button type="button" className={`${BTN_SECONDARY} !py-1.5 !text-[13px]`} onClick={onClose}>Cancel</button>
        </div>
      </div>
      {/* One scroll area with the heading above: in a short panel a list of its own got no height and slid under the status bar. */}
      <ul className="divide-y divide-[#E3E5E8]">
        {matches.map((m, i) => {
          const c = context(words, m.from, m.to, 4);
          const at = words[m.from].start;
          return (
            <li key={`${m.from}-${m.head}`} data-testid="transcript-remove-item" className="flex items-start gap-2 px-3 py-2.5" style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 52px' }}>
              <input type="checkbox" aria-label={`Remove “${c.text}” at ${timecode(at % SOURCE_STRIDE)}`} checked={!out[i] && !skip.has(i)} disabled={out[i]} onChange={() => toggle(i)} className="mt-1.5 h-4 w-4 shrink-0 accent-black" />
              <button type="button" aria-label={`Play from just before ${timecode(at % SOURCE_STRIDE)}`} title="Play from a second before" onClick={() => onPlay(Math.max(0, at - 1))}
                className={`grid h-7 w-7 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] ${FOCUS}`}><Play size={12} aria-hidden /></button>
              <p className={`min-w-0 flex-1 text-[13px] leading-snug ${out[i] ? 'text-[#6B6F76] line-through' : 'text-[#4A4E55]'}`}>
                <span className="mr-1.5 tabular-nums text-[12px] text-[#6B6F76]">{timecode(at % SOURCE_STRIDE)}</span>
                {c.before} <strong className="rounded-[3px] bg-[#FFF1B3] px-0.5 font-semibold text-black">{c.text}</strong> {c.after}
                {out[i] && <span className="ml-1 no-underline">(already cut)</span>}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
