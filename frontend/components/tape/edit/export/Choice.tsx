'use client';

import { useRef, type KeyboardEvent } from 'react';
import { SEGMENT, SEGMENTED } from '../../ui';

/** A row of choices where one is picked (720p / 1080p / 4K). One tab stop; the arrow keys move the pick, as radio buttons do. */
export function Choice<T extends string | number>({ label, value, options, onPick, disabled = false }: { label: string; value: T; options: Array<{ id: T; label: string }>; onPick: (id: T) => void; disabled?: boolean }) {
  const row = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const at = Math.max(0, options.findIndex((o) => o.id === value));
    const next = options[(at + step + options.length) % options.length];
    onPick(next.id);
    row.current?.querySelector<HTMLButtonElement>(`[data-choice="${next.id}"]`)?.focus();
  };
  return (
    <div ref={row} role="radiogroup" aria-label={label} onKeyDown={onKey} className={`${SEGMENTED} w-fit`}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" data-choice={o.id} aria-checked={o.id === value} tabIndex={o.id === value ? 0 : -1} disabled={disabled} onClick={() => onPick(o.id)} className={`${SEGMENT} disabled:opacity-50`}>{o.label}</button>
      ))}
    </div>
  );
}
