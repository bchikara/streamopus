'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, Play } from 'lucide-react';
import { applySuggestion, applySuggestions, isApplied, isFiller, previewTotals, removeLabel, restoreLabel, restoreSuggestion, selectedOf, stepLabel, totalsLabel, type CleanupOptions, type Suggestion } from '@/lib/edit/cleanup';
import { SOURCE_STRIDE, spoken, type EditDoc } from '@/lib/edit/doc';
import { MAX_EDIT_CLIPS, type TextWord, type WordMap } from '@/lib/edit/text';
import { context } from '@/lib/edit/textSearch';
import { timecode } from '@/lib/edit/timeline';
import { BTN_PRIMARY_SM, BTN_SECONDARY, CHIP, FOCUS } from '@/components/tape/ui';

/**
 * One kind of suggestion (filler words, or silences) with its review list.
 * The pattern is Descript's filler-word review and Grammarly's suggestion
 * list: the total is shown before anything changes, every item can be heard
 * and decided on its own, every item starts ticked and "Remove all" (or
 * "Remove N selected" once some are unticked) is one undo step, and an item
 * that was removed stays in the list with "Restore", so nothing is ever out
 * of reach. Rejected: a one-click clean-up with no list (Riverside's Magic
 * Audio style), because cuts nobody can review are the top complaint
 * about automatic clean-up (docs/editor/EDITOR_RESEARCH.txt section 3).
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

interface ListProps {
  title: string;
  items: ReadonlyArray<Suggestion>;
  applied: ReadonlyArray<boolean>;
  off: ReadonlySet<string>;
  words: ReadonlyArray<TextWord>;
  quietText?: string;
  sourceOf?: (sourceSec: number) => string | null;
  onPlay: (sourceSec: number) => void;
  onTick: (id: string, on: boolean) => void;
  onTickAll: (on: boolean) => void;
  onToggle: (s: Suggestion, isOut: boolean) => void;
}

/**
 * The review list. Each suggestion still waiting has a tick (on by default,
 * as Descript's filler-word review and a mail client's bulk select): untick
 * what should stay, then "Remove N selected" takes the rest out as one undo
 * step. Every row can be heard first (Play starts a second before it).
 */
function ReviewList({ title, items, applied, off, words, quietText, sourceOf, onPlay, onTick, onTickAll, onToggle }: ListProps) {
  const waiting = items.filter((_, i) => !applied[i]);
  const ticked = waiting.filter((s) => !off.has(s.id)).length;
  const all = useRef<HTMLInputElement>(null);
  useEffect(() => { if (all.current) all.current.indeterminate = ticked > 0 && ticked < waiting.length; }, [ticked, waiting.length]);
  return (
    <div className="border-t border-[#E3E5E8]">
      {waiting.length > 1 && (
        <label className="flex items-center gap-2 px-3 py-2 text-[12px] font-medium text-[#4A4E55]">
          <input ref={all} type="checkbox" checked={ticked === waiting.length} onChange={(e) => onTickAll(e.target.checked)} className={`h-4 w-4 accent-black ${FOCUS}`} data-testid="cleanup-select-all" />
          Select all ({ticked} of {waiting.length})
        </label>
      )}
      <ul aria-label={`${title} to review`} className="max-h-[46vh] divide-y divide-[#E3E5E8] overflow-y-auto border-t border-[#E3E5E8]">
        {items.map((s, i) => (
          <li key={s.id} data-testid="cleanup-item" data-out={applied[i] || undefined} data-picked={(!applied[i] && !off.has(s.id)) || undefined} className="flex items-start gap-2 px-3 py-2.5" style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 58px' }}>
            <input type="checkbox" aria-label={`Remove the one at ${timecode(s.start % SOURCE_STRIDE)}`} checked={!applied[i] && !off.has(s.id)} disabled={applied[i]} onChange={(e) => onTick(s.id, e.target.checked)}
              className={`mt-1.5 h-4 w-4 shrink-0 accent-black disabled:opacity-30 ${FOCUS}`} data-testid="cleanup-pick" />
            <button type="button" aria-label={`Play from just before ${timecode(s.start % SOURCE_STRIDE)}`} title="Play from a second before" onClick={() => onPlay(Math.max(s.start - (s.start % SOURCE_STRIDE), s.start - 1))}
              className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full border-[1.5px] border-black bg-white hover:bg-[#F6F7F8] ${FOCUS}`}><Play size={12} aria-hidden /></button>
            <p className={`min-w-0 flex-1 text-[13px] leading-snug ${applied[i] ? 'text-[#6B6F76] line-through' : ''}`}>
              <span className="mr-1.5 tabular-nums text-[12px] text-[#6B6F76]">{timecode(s.start % SOURCE_STRIDE)}</span>
              {sourceOf?.(s.start) && <span className="mr-1.5 rounded-full bg-[#F6F7F8] px-1.5 py-px text-[11px] font-medium text-[#4A4E55]">{sourceOf(s.start)}</span>}
              <Line s={s} words={words} quietText={quietText} />
            </p>
            <button type="button" className={SMALL} onClick={() => onToggle(s, applied[i])}>{applied[i] ? 'Restore' : 'Remove'}</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function totalsText(items: number, pending: number, chosen: number, totals: { places: number; seconds: number }): string {
  if (pending === 0) return `All ${items} removed. Each one can be restored below.`;
  if (chosen === 0) return 'Nothing selected. Tick the ones to remove.';
  return totalsLabel(totals);
}

export function SuggestionGroup({ title, none, items, words, doc, map, opts, onChange, onPlay, onSay, sourceOf, quietText, children }: Props) {
  const [open, setOpen] = useState(false);
  const [off, setOff] = useState<ReadonlySet<string>>(() => new Set());
  const applied = useMemo(() => items.map((s) => isApplied(doc, words, map, s, opts)), [items, doc, words, map, opts]);
  const pending = useMemo(() => items.filter((_, i) => !applied[i]), [items, applied]);
  const chosen = useMemo(() => selectedOf(pending, off), [pending, off]);
  const totals = useMemo(() => previewTotals(doc, words, chosen, opts), [doc, words, chosen, opts]);
  const kind = title.toLowerCase();

  const removeChosen = () => {
    const made = applySuggestions(doc, words, chosen, opts);
    if (!made) { onSay('Nothing left to remove.'); return; }
    onChange(made.doc, stepLabel(chosen, made.places));
    if (made.skipped > 0) onSay(`${made.skipped} left in place. ${FULL}`);
  };
  const toggle = (s: Suggestion, isOut: boolean) => {
    const next = isOut ? restoreSuggestion(doc, words, s, opts) : applySuggestion(doc, words, s, opts);
    if (!next) { onSay(isOut ? 'Already back.' : 'Nothing left to remove there.'); return; }
    if (next.clips.length > MAX_EDIT_CLIPS) { onSay(FULL); return; }
    onChange(next, isOut ? restoreLabel(s) : stepLabel([s], 1));
  };
  const tick = (id: string, on: boolean) => setOff((prev) => { const next = new Set(prev); if (on) next.delete(id); else next.add(id); return next; });
  const tickAll = (on: boolean) => setOff(on ? new Set() : new Set(pending.map((s) => s.id)));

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
            <p className="text-[13px] text-[#4A4E55]" data-testid="cleanup-totals">{totalsText(items.length, pending.length, chosen.length, totals)}</p>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className={BTN_PRIMARY_SM} disabled={chosen.length === 0} onClick={removeChosen} data-testid="cleanup-remove">{removeLabel(chosen.length, pending.length, items.length)}</button>
              <button type="button" className={BTN_SECONDARY} aria-expanded={open} onClick={() => setOpen((v) => !v)}>Review <ChevronDown size={14} aria-hidden className={open ? 'rotate-180' : ''} /></button>
            </div>
          </>
        )}
      </div>
      {open && items.length > 0 && (
        <ReviewList title={title} items={items} applied={applied} off={off} words={words} quietText={quietText} sourceOf={sourceOf} onPlay={onPlay} onTick={tick} onTickAll={tickAll} onToggle={toggle} />
      )}
    </section>
  );
}
