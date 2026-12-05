'use client';

import { lookKey, useSessionPacks } from '@/lib/packs/useWorkspacePacks';
import { useMemo, useState } from 'react';
import { Sheet } from '@/components/cue/Sheet';
import { BTN_SECONDARY, INPUT } from '@/components/tape/ui';
import type { ShowState } from '@/lib/stage/show';
import { Card, CountdownCard, LowerThirdCard, MomentCard, OnAirSwitch } from './ShowCards';
import type { StudioShow } from './useStudioShow';
import { useStageState } from '@/lib/studio/stageStore';
import { OverlayLinkPanel } from '@/components/tape/setups/OverlayLinkPanel';
import { GraphicsCard } from './GraphicsCard';
import { AlertsCard } from './AlertsCard';
import { LookCard } from './LookCard';
import { showPresets, type ShowPresets } from '@/lib/packs/presets';

/**
 * The Show panel: run the show live, not just design it
 * (docs/research/STREAM_CONTROL_PANEL.md step 1 and section 5). References:
 * StreamYard's banner list (click a banner, it is on air; click again to
 * take it down), the Streamlabs Controller and vMix/OBS title hotkeys (fire a
 * graphic with one key), Restream's overlay toggles. Behavioural pattern kept:
 * one press puts a value on air at once, no "Send to air", and nothing here
 * edits the saved scene; the stream page and the studio program both draw it.
 * Clean feed sits on top because it is the "get everything off screen" panic
 * switch. Host and producers only; works as a bottom sheet on a phone.
 */

type Run = StudioShow['run'];
const TAP = 'min-h-11 max-sm:min-h-14';

function GoalCard({ show, run, busy }: { show: ShowState | null; run: Run; busy: boolean }) {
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

function TickerCard({ show, run, busy, presets }: { show: ShowState | null; run: Run; busy: boolean; presets: ShowPresets }) {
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

/** The on-air setup's overlay link (OBS browser source); only its owner sees it (a producer gets nothing). */
function OverlayLinkCard() {
  const setupId = useStageState()?.scene?.setupId;
  return setupId ? <OverlayLinkPanel setupId={setupId} compact hideIfNotOwner /> : null;
}

export function ShowPanel({ isOpen, onClose, studio }: { isOpen: boolean; onClose: () => void; studio: StudioShow }) {
  const { show, offset, run, busy } = studio;
  const clean = Boolean(show?.clean);
  // The on-air setup's show pack gives the cards its own words (lib/packs/presets.ts); a pack switch changes them for everyone.
  const stage = useStageState();
  const live = stage?.scene;
  // A pack made in the theme builder or imported gives its presets too: the packs of the session's setup workspace,
  // so a producer from another account sees the host's (lib/packs/useWorkspacePacks.ts useSessionPacks).
  const { packs, tick } = useSessionPacks(stage?.sessionId, lookKey(live?.scenes ?? []));
  const presets = useMemo(() => showPresets(live?.scenes ?? [], live?.brand ?? null, packs), [live?.scenes, live?.brand, packs, tick]); // eslint-disable-line react-hooks/exhaustive-deps -- tick re-reads the pack registry
  return (
    <Sheet open={isOpen} onClose={onClose} side="right" docked title="Show">
      <div className="space-y-3 bg-[#F6F7F8] p-3 pb-6">
        <section aria-label="Clean feed" className={`flex items-center justify-between gap-3 rounded-[20px] border-2 border-black p-4 ${clean ? 'bg-black text-white' : 'bg-white'}`}>
          <div className="min-w-0">
            <p className="font-tape-display text-[17px] font-medium">Clean feed <kbd className={`ml-1 text-[11px] font-semibold ${clean ? 'text-[#C9CDD2]' : 'text-[#4A4E55]'}`}>G</kbd></p>
            <p className={`text-[13px] ${clean ? 'text-[#C9CDD2]' : 'text-[#4A4E55]'}`}>{clean ? 'Overlays are hidden on air. People and screens stay.' : 'Hide every overlay on air with one press.'}</p>
          </div>
          <OnAirSwitch label="Clean feed" on={clean} disabled={busy} onChange={(on) => void run({ type: 'clean', on })} />
        </section>
        <MomentCard show={show} run={run} busy={busy} presets={presets} />
        <AlertsCard alerts={studio.alerts} layers={studio.layers} />
        <LowerThirdCard show={show} offset={offset} run={run} busy={busy} presets={presets} />
        <CountdownCard show={show} offset={offset} run={run} busy={busy} />
        <GoalCard show={show} run={run} busy={busy} />
        <TickerCard show={show} run={run} busy={busy} presets={presets} />
        {isOpen && <OverlayLinkCard />}
        <GraphicsCard layers={studio.layers} show={show} run={run} busy={busy} />
        {isOpen && <LookCard tick={tick} />}
        <p className="px-1 text-[12px] leading-relaxed text-[#4A4E55]">Changes here go on air at once. Only Look changes the saved setup; the rest never changes your saved scenes. A scene&apos;s own countdown, goal and ticker follow these values.</p>
      </div>
    </Sheet>
  );
}
