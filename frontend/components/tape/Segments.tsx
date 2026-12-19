'use client';

import { useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { FOCUS } from './ui';

/**
 * A segmented choice that always fits its column (the editor's side panel is 250-460 px wide, a phone less).
 * Pattern: iOS's segmented control and Figma's property panel: equal-width segments in one row; when the
 * column is too narrow for the longest label, Figma's panel stacks them into an even grid of proper cells
 * (rounded cells in a rounded frame) instead of letting a pill stretch and spill its text onto a second line.
 * One tab stop; the arrow keys move the pick, as radio buttons do (export/Choice.tsx).
 */

export interface SegmentOption<T> { id: T; label: string; testId?: string; ariaLabel?: string; title?: string; disabled?: boolean }

/** Cell padding (px-2 each side), gap between cells and the frame's padding plus border, in px. */
const CELL_PAD = 16;
const GAP = 2;
const FRAME = 7;

/** The fewest rows whose columns all fit the longest label; `n` rows (one cell each) when nothing fits. */
export function rowsToFit(count: number, widest: number, width: number): number {
  for (let rows = 1; rows <= count; rows++) {
    const cols = Math.ceil(count / rows);
    if (cols * (widest + CELL_PAD) + (cols - 1) * GAP + FRAME <= width) return rows;
  }
  return count;
}

export function Segments<T extends string | number>({ label, labelledBy, value, options, onPick, testId, className = '' }: {
  label?: string; labelledBy?: string; value: T; options: Array<SegmentOption<T>>; onPick: (id: T) => void; testId?: string; className?: string;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [rows, setRows] = useState(1);
  const count = options.length;
  // Measured again when the labels change (a new array each render with the same labels changes nothing).
  const labels = options.map((o) => o.label).join('|');
  useLayoutEffect(() => {
    const el = row.current;
    if (!el) return;
    const fit = () => {
      const widest = Math.max(0, ...[...el.querySelectorAll<HTMLElement>('[data-seg-label]')].map((s) => s.scrollWidth));
      if (el.clientWidth > 0) setRows(rowsToFit(count, widest, el.getBoundingClientRect().width));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [count, labels]);
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const usable = options.filter((o) => !o.disabled);
    const at = Math.max(0, usable.findIndex((o) => o.id === value));
    const next = usable[(at + step + usable.length) % usable.length];
    if (!next) return;
    onPick(next.id);
    row.current?.querySelector<HTMLButtonElement>(`[data-seg="${String(next.id)}"]`)?.focus();
  };
  const one = rows === 1;
  const cols = Math.ceil(options.length / rows);
  const picked = options.some((o) => o.id === value);
  return (
    <div ref={row} role="radiogroup" aria-label={label} aria-labelledby={labelledBy} data-testid={testId} data-rows={rows} onKeyDown={onKey}
      className={`grid w-full gap-0.5 border-[1.5px] border-black bg-white p-0.5 ${one ? 'rounded-full' : 'rounded-[14px]'} ${className}`}
      style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
      {options.map((o, i) => (
        <button key={String(o.id)} type="button" role="radio" data-seg={String(o.id)} data-testid={o.testId} aria-checked={o.id === value} aria-label={o.ariaLabel} title={o.title}
          tabIndex={o.id === value || (!picked && i === 0) ? 0 : -1} disabled={o.disabled} onClick={() => onPick(o.id)}
          className={`min-w-0 overflow-hidden px-2 py-1 text-center text-[12px] font-medium hover:bg-[#F6F7F8] aria-checked:bg-black aria-checked:text-white disabled:opacity-40 disabled:hover:bg-transparent ${one ? 'rounded-full' : 'rounded-[10px]'} ${FOCUS}`}>
          <span data-seg-label className="inline-block max-w-full truncate whitespace-nowrap align-middle">{o.label}</span>
        </button>
      ))}
    </div>
  );
}
