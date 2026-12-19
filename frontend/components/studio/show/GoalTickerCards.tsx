'use client';

import { useState } from 'react';
import { BTN_SECONDARY, INPUT } from '@/components/tape/ui';
import type { ShowState } from '@/lib/stage/show';
import type { ShowPresets } from '@/lib/packs/presets';
import { Card, OnAirSwitch } from './ShowCards';
import type { StudioShow } from './useStudioShow';

/** The Show panel's Goal and Ticker cards (see ShowPanel for references). */

type Run = StudioShow['run'];
const TAP = 'min-h-11 max-sm:min-h-14';

export function GoalCard({ show, run, busy }: { show: ShowState | null; run: Run; busy: boolean }) {
  const goal = show?.goal ?? { on: false, label: 'Goal', current: 0, target: 100 };
  const [label, setLabel] = useState(goal.label);
  const [target, setTarget] = useState(String(goal.target));
  const save = () => { const t = Number(target); void run({ type: 'goal', label: label.trim() || 'Goal', ...(Number.isFinite(t) && t >= 1 ? { target: Math.round(t) } : {}) }); };
  return (
    <Card title="Goal" status={<OnAirSwitch label="Goal on air" on={goal.on} disabled={busy} onChange={(on) => void run({ type: 'goal', on, label: label.trim() || 'Goal' })} />}>
      <div className="flex gap-2">
        <input aria-label="Goal label" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} onBlur={save} className={`${INPUT} ${TAP} flex-1`} />
        <input aria-label="Goal target" inputMode="numeric" value={target} onChange={(e) => setTarget(e.target.value.replace(/\D/g, '').slice(0, 10))} onBlur={save} className={`${INPUT} ${TAP} w-24 text-center`} />
      </div>
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Goal minus one" disabled={busy} onClick={() => void run({ type: 'goal', delta: -1 })} className={`${BTN_SECONDARY} ${TAP} w-14 text-[18px]`}>-1</button>
        <p className="flex-1 text-center font-tape-display text-[28px] tabular-nums">{goal.current} <span className="text-[16px] text-[#4A4E55]">/ {goal.target}</span></p>
        <button type="button" aria-label="Goal plus one" disabled={busy} onClick={() => void run({ type: 'goal', delta: 1 })} className={`${BTN_SECONDARY} ${TAP} w-14 text-[18px]`}>+1</button>
      </div>
    </Card>
  );
}

export function TickerCard({ show, run, busy, presets }: { show: ShowState | null; run: Run; busy: boolean; presets: ShowPresets }) {
  const ticker = show?.ticker ?? { on: false, text: '' };
  const [text, setText] = useState(ticker.text);
  const changed = text.trim() !== ticker.text;
  return (
    <Card title="Ticker" status={<OnAirSwitch label="Ticker on air" on={ticker.on} disabled={busy || (!ticker.on && !text.trim())} onChange={(on) => void run({ type: 'ticker', on, text: text.trim() })} />}>
      {presets.ticker.length > 0 && (
        <div role="group" aria-label="Ready-made ticker lines" className="flex flex-wrap gap-2">
          {presets.ticker.map((line) => (
            <button key={line} type="button" disabled={busy} aria-pressed={ticker.on && ticker.text === line} onClick={() => { setText(line); void run({ type: 'ticker', on: true, text: line }); }}
              className={`${BTN_SECONDARY} ${TAP} max-w-full truncate px-4 aria-pressed:bg-black aria-pressed:text-white`}>{line}</button>
          ))}
        </div>
      )}
      <textarea aria-label="Ticker text" value={text} maxLength={280} rows={2} onChange={(e) => setText(e.target.value)} placeholder="Next up, links, a schedule" className={`${INPUT} resize-none`} />
      {changed && <button type="button" disabled={busy} onClick={() => void run({ type: 'ticker', text: text.trim() })} className={`${BTN_SECONDARY} ${TAP} w-full`}>{ticker.on ? 'Update on air' : 'Save text'}</button>}
    </Card>
  );
}
