'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { FOCUS, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { liveSound } from '@/lib/audio/liveDsp/micProcessing';

/** A settings row with a switch (the Mixer's mix-minus row, components/studio/mixer/MixMinusRow.tsx). */
export function SwitchRow({ label, hint, on, onChange, disabled, testId }: { label: string; hint?: ReactNode; on: boolean; onChange: (on: boolean) => void; disabled?: boolean; testId?: string }) {
  return (
    <li>
      <button type="button" role="switch" aria-checked={on} disabled={disabled} data-testid={testId} onClick={() => onChange(!on)}
        className={`flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-[#F6F7F8] disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS}`}>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-medium">{label}</span>
          {hint && <span className="block text-[12px] text-[#4A4E55]">{hint}</span>}
        </span>
        <span aria-hidden className={`relative h-5 w-8 shrink-0 rounded-full border-[1.5px] border-black ${on ? 'bg-[#C7F000]' : 'bg-white'}`}>
          <span className={`absolute top-[2px] h-3 w-3 rounded-full bg-black transition-[left] ${on ? 'left-[14px]' : 'left-[2px]'}`} />
        </span>
      </button>
    </li>
  );
}

/** A row of named choices (one picked), as a radio group. */
export function Choice<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: ReadonlyArray<{ id: T; label: string }>; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <li className="space-y-1.5 px-3 py-2.5">
      <p className="text-[14px] font-medium">{label}</p>
      <div role="radiogroup" aria-label={label} className={`${SEGMENTED} w-fit flex-wrap`}>
        {options.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={value === o.id} disabled={disabled} onClick={() => onChange(o.id)}
            className={`${SEGMENT} px-3 text-[13px] disabled:opacity-60 ${FOCUS}`}>{o.label}</button>
        ))}
      </div>
    </li>
  );
}

const fill = (db: number) => Math.max(0, Math.min(1, (db + 60) / 60));

/**
 * The live meter (Logic / OBS pattern): what the mic gives (input), what goes out (output, after the
 * chain) and how far the compressor and limiter pull it down (gain reduction, drawn from the right),
 * plus whether the gate is open. Updated straight on the elements from the worklet's readings, so the
 * panel does not re-render 20 times a second. Shows nothing made up when no reading arrives.
 */
export function LiveMeterBars() {
  const inBar = useRef<HTMLDivElement | null>(null);
  const outBar = useRef<HTMLDivElement | null>(null);
  const grBar = useRef<HTMLDivElement | null>(null);
  const gate = useRef<HTMLSpanElement | null>(null);
  useEffect(() => liveSound.onMeter((m) => {
    if (inBar.current) { inBar.current.style.transform = `scaleX(${fill(m.inDb)})`; inBar.current.dataset.db = m.inDb.toFixed(1); }
    if (outBar.current) { outBar.current.style.transform = `scaleX(${fill(m.outDb)})`; outBar.current.dataset.db = m.outDb.toFixed(1); }
    if (grBar.current) { grBar.current.style.transform = `scaleX(${Math.min(1, -m.grDb / 24)})`; grBar.current.dataset.db = m.grDb.toFixed(1); }
    if (gate.current) { gate.current.textContent = m.gateOpen ? 'Gate open' : 'Gate closed'; gate.current.dataset.open = String(m.gateOpen); }
  }), []);
  const bar = 'h-1.5 w-full overflow-hidden rounded-full bg-[#E3E5E8]';
  return (
    <div className="space-y-1.5 px-3 py-2.5" data-testid="live-meter">
      <p className="flex items-baseline justify-between text-[12px] text-[#4A4E55]"><span>Mic</span><span ref={gate} data-testid="live-gate" /></p>
      <div aria-hidden className={bar}><div ref={inBar} data-testid="live-meter-in" data-db="-120" className="h-full origin-left rounded-full bg-[#4A4E55]" style={{ transform: 'scaleX(0)' }} /></div>
      <p className="text-[12px] text-[#4A4E55]">Sent and recorded</p>
      <div aria-hidden className={bar}><div ref={outBar} data-testid="live-meter-out" data-db="-120" className="h-full origin-left rounded-full bg-[#C7F000] ring-1 ring-black/20" style={{ transform: 'scaleX(0)' }} /></div>
      <p className="text-[12px] text-[#4A4E55]">Gain reduction</p>
      <div aria-hidden className={bar}><div ref={grBar} data-testid="live-meter-gr" data-db="0" className="ml-auto h-full origin-right rounded-full bg-black" style={{ transform: 'scaleX(0)' }} /></div>
    </div>
  );
}
