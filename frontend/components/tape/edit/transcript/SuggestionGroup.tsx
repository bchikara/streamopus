'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, Play } from 'lucide-react';
import { applySuggestion, applySuggestions, isApplied, isFiller, previewTotals, restoreLabel, restoreSuggestion, stepLabel, totalsLabel, type CleanupOptions, type Suggestion } from '@/lib/edit/cleanup';
import { SOURCE_STRIDE, spoken, type EditDoc } from '@/lib/edit/doc';
import { MAX_EDIT_CLIPS, type TextWord, type WordMap } from '@/lib/edit/text';
import { context } from '@/lib/edit/textSearch';
import { timecode } from '@/lib/edit/timeline';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, FOCUS } from '@/components/tape/ui';

/**
 * One kind of suggestion (filler words, or silences) with its review list.
 * The pattern is Descript's filler-word review and Grammarly's suggestion
 * list: the total is shown before anything changes, every item can be heard
 * and decided on its own, "Remove all" is one undo step, and an item that
 * was removed stays in the list with "Restore", so nothing is ever out of
 * reach.
 */

interface Props {
  title: string;
  /** Shown when nothing was found, e.g. "No filler words found." */
  none: string;
  items: ReadonlyArray<Suggestion>;
  words: ReadonlyArray<TextWord>;
  doc: EditDoc;
  map: WordMap;
  opts: CleanupOptions;
  onChange: (next: EditDoc, label: string) => void;
  onPlay: (sourceSec: number) => void;
  onSay: (text: string) => void;
  /** The name of the added source a moment of the source axis is in; null for the edit's own take. Shown on items of other sources. */
  sourceOf?: (sourceSec: number) => string | null;
  /** How a silence reads in the list ("with no sound" when not given). */
  quietText?: string;
  children?: ReactNode;
}

const SMALL = `rounded-full border-[1.5px] border-black bg-white px-2.5 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`;
const FULL = 'This edit has as many cuts as it can hold.';

function Line({ s, words, quietText }: { s: Suggestion; words: ReadonlyArray<TextWord>; quietText?: string }) {
  if (!isFiller(s)) return <span>{spoken(s.end - s.start)} {quietText ?? 'with no sound'}</span>;
  const c = context(words, s.wordIndex, s.wordIndex + Math.max(1, s.wordCount ?? 1) - 1, 4);
  return <span className="text-[#4A4E55]">{c.before} <strong className="rounded-[3px] bg-[#FFF1B3] px-0.5 font-semibold text-black">{c.text}</strong> {c.after}</span>;
}

export function SuggestionGroup({ title, none, items, words, doc, map, opts, onChange, onPlay, onSay, sourceOf, quietText, children }: Props) {
  const [open, setOpen] = useState(false);
  const applied = useMemo(() => items.map((s) => isApplied(doc, words, map, s, opts)), [items, doc, words, map, opts]);
  const pending = useMemo(() => items.filter((_, i) => !applied[i]), [items, applied]);
  const totals = useMemo(() => previewTotals(doc, words, pending, opts), [doc, words, pending, opts]);
  const kind = title.toLowerCase();

  const removeAll = () => {
    const made = applySuggestions(doc, words, pending, opts);
    if (!made) { onSay('Nothing left to remove.'); return; }
    onChange(made.doc, stepLabel(pending, made.places));
    if (made.skipped > 0) onSay(`${made.skipped} left in place. ${FULL}`);
  };
  const toggle = (s: Suggestion, isOut: boolean) => {
    const next = isOut ? restoreSuggestion(doc, words, s, opts) : applySuggestion(doc, words, s, opts);
    if (!next) { onSay(isOut ? 'Already back.' : 'Nothing left to remove there.'); return; }
    if (next.clips.length > MAX_EDIT_CLIPS) { onSay(FULL); return; }
    onChange(next, isOut ? restoreLabel(s) : stepLabel([s], 1));
  };

  return (
    <section aria-label={title} data-testid={`cleanup-${kind.replace(/\s+/g, '-')}`} className="rounded-[20px] border-[1.5px] border-black bg-white">
      <div className="space-y-2.5 p-3.5">
        <div className="flex items-center gap-2">
          <h3 className="text-[14px] font-semibold">{title}</h3>
          <span className={CHIP} data-testid="cleanup-count">{items.length}</span>
        </div>
        {children}
        {items.length === 0 ? <p className="text-[13px] text-[#4A4E55]">{none}</p> : (
          <>
            <p className="text-[13px] text-[#4A4E55]" data-testid="cleanup-totals">{pending.length === 0 ? `All ${items.length} removed. Each one can be restored below.` : totalsLabel(totals)}</p>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={BTN_PRIMARY_SM} disabled={pending.length === 0} onClick={removeAll}>Remove all{pending.length > 0 && pending.length < items.length ? ` ${pending.length}` : ''}</button>
              <button type="button" className={BTN_SECONDARY} aria-expanded={open} onClick={() => setOpen((v) => !v)}>Review <ChevronDown size={14} aria-hidden className={open ? 'rotate-180' : ''} /></button>
            </div>
          </>
        )}
      </div>
      {open && items.length > 0 && (
        <ul aria-label={`${title} to review`} className="max-h-[46vh] divide-y divide-[#E3E5E8] overflow-y-auto border-t border-[#E3E5E8]">
          {items.map((s, i) => (
            <li key={s.id} data-testid="cleanup-item" data-out={applied[i] || undefined} className="flex items-start gap-2 px-3 py-2.5" style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 58px' }}>
              <button type="button" aria-label={`Play from just before ${timecode(s.start % SOURCE_STRIDE)}`} title="Play from a second before" onClick={() => onPlay(Math.max(s.start - (s.start % SOURCE_STRIDE), s.start - 1))}
                className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] ${FOCUS}`}><Play size={12} aria-hidden /></button>
              <p className={`min-w-0 flex-1 text-[13px] leading-snug ${applied[i] ? 'text-[#9AA0A8] line-through' : ''}`}>
                <span className="mr-1.5 tabular-nums text-[12px] text-[#6B6F76]">{timecode(s.start % SOURCE_STRIDE)}</span>
                {sourceOf?.(s.start) && <span className="mr-1.5 rounded-full bg-[#F6F7F8] px-1.5 py-px text-[11px] font-medium text-[#4A4E55]">{sourceOf(s.start)}</span>}
                <Line s={s} words={words} quietText={quietText} />
              </p>
              <button type="button" className={SMALL} onClick={() => toggle(s, applied[i])}>{applied[i] ? 'Restore' : 'Remove'}</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
