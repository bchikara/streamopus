'use client';

import { Minus, Plus, Users } from 'lucide-react';

/**
 * How many people the layout is previewed with. Pattern: StreamYard's layout
 * preview and Figma's number fields, a compact stepper you can click or nudge
 * (one step per click, arrow keys on the number) instead of a 12-row
 * dropdown. It is a preview aid, so it steps out of the way on scenes that
 * show nobody (Starting soon, BRB).
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const STEP = `grid h-7 w-7 place-items-center rounded-full text-[#4A4E55] hover:bg-[#F6F7F8] hover:text-black disabled:opacity-30 disabled:hover:bg-transparent ${FOCUS}`;

export function PeopleStepper({ value, onChange, min = 1, max = 12, disabled = false }: { value: number; onChange: (n: number) => void; min?: number; max?: number; disabled?: boolean }) {
  const set = (n: number) => onChange(Math.min(max, Math.max(min, n)));
  return (
    <div role="group" aria-label="People on stage in this preview" title={disabled ? 'This scene shows nobody, so there is nothing to preview' : 'Preview the layout with this many people on stage'}
      className={`flex items-center gap-0.5 rounded-full border-[1.5px] border-black bg-white p-0.5 ${disabled ? 'opacity-50' : ''}`}>
      <Users size={15} aria-hidden className="ml-2 mr-0.5 text-[#4A4E55]" />
      <button type="button" aria-label="One person fewer" disabled={disabled || value <= min} onClick={() => set(value - 1)} className={STEP}><Minus size={14} aria-hidden /></button>
      <span
        role="spinbutton" tabIndex={disabled ? -1 : 0} aria-valuenow={value} aria-valuemin={min} aria-valuemax={max} aria-valuetext={`${value} ${value === 1 ? 'person' : 'people'}`} aria-label="People in the preview"
        onKeyDown={(e) => {
          const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, Home: min - value, End: max - value }[e.key];
          if (d === undefined || disabled) return;
          e.preventDefault(); set(value + d);
        }}
        className={`min-w-[1.75rem] rounded-full text-center text-[13px] font-semibold tabular-nums text-black ${FOCUS}`}>{value}</span>
      <button type="button" aria-label="One person more" disabled={disabled || value >= max} onClick={() => set(value + 1)} className={STEP}><Plus size={14} aria-hidden /></button>
    </div>
  );
}
