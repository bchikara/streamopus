'use client';

import { useEffect, useState } from 'react';
import { CLEAN_MIN } from '@/lib/edit/cleanSound';
import { FOCUS } from '@/components/tape/ui';

/**
 * The clean-up / Studio sound strength slider (0-100% in tens; 0 = as recorded). It moves freely and applies on release: each step
 * is a cleaned copy made on the server, so dragging past six values must not ask for six copies.
 */
export function CleanAmountSlider({ label, ariaLabel, amount, onCommit, testId }: { label: string; ariaLabel: string; amount: number; onCommit: (n: number) => void; testId: string }) {
  const [draft, setDraft] = useState(amount);
  useEffect(() => { setDraft(amount); }, [amount]);
  const commit = () => { if (draft !== amount) onCommit(draft); };
  return (
    <label className="flex items-center gap-2.5 text-[12px] text-[#4A4E55]">
      <span className="w-16 shrink-0">{label}</span>
      <input type="range" data-testid={testId} min={CLEAN_MIN} max={100} step={10} value={draft} aria-label={ariaLabel} aria-valuetext={`${draft}%`}
        onChange={(e) => setDraft(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit}
        className={`h-1 min-w-0 flex-1 accent-black ${FOCUS}`} />
      <span className="w-10 shrink-0 text-right tabular-nums">{draft}%</span>
    </label>
  );
}
