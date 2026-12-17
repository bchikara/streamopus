'use client';

import { useEffect, useRef, useState } from 'react';
import { LIST_CARD } from '@/components/tape/ui';
import { setLiveDsp } from '@/lib/audio/liveDsp/micProcessing';
import { COMP_CHOICES, EQ_LABEL, LIVE_EQS, type ChainNote, type CompChoice, type LiteChoice, type LiveEq } from '@/lib/audio/liveDsp/settings';
import { GATE_MAX_DB, GATE_MIN_DB } from '@/lib/edit/voiceFx';
import { Choice, LiveMeterBars, SwitchRow } from './parts';
import { useLiveSound } from './useLiveSound';

/**
 * This person's mic processing (tracker audio-live-dsp). NVIDIA Broadcast / Krisp pattern: one named
 * switch per tool and the fewest knobs that matter (the gate's threshold, a compressor amount), over
 * OBS's fixed filter order, which this list follows top to bottom. Settings are kept per microphone.
 */

const NOTE: Record<ChainNote, string> = {
  'gate-needs-ns-off': 'The gate is off while noise suppression is on in Settings > Audio: both cut the room between words and together they clip word endings.',
  'lite-no-gate': 'Low-CPU mode: the gate is off.',
  'lite-no-deess': 'Low-CPU mode: the de-esser is off.',
  'lite-no-pitch': 'Low-CPU mode: higher and deeper voices are off.',
};
const COMP_LABEL: Record<CompChoice, string> = { off: 'Off', light: 'Light', medium: 'Medium', strong: 'Strong' };
const LITE_LABEL: Record<LiteChoice, string> = { auto: 'Auto', on: 'On', off: 'Off' };

/** True when processing first went on during the running take: that take's recorder still has the plain mic. */
function useLateForTake(attached: boolean, recording: boolean): boolean {
  const was = useRef(attached);
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (attached && !was.current && recording) setLate(true);
    was.current = attached;
  }, [attached, recording]);
  useEffect(() => { if (!recording) setLate(false); }, [recording]);
  return late;
}

export function MySoundSection({ recording }: { recording: boolean }) {
  const s = useLiveSound();
  const late = useLateForTake(s.attached, recording);
  const d = s.dsp;
  const off = !d.on;
  const lite = s.plan.mode === 'lite';
  return (
    <section aria-label="Mic processing" className="space-y-2">
      <h3 className="px-1 text-[13px] font-semibold">Mic processing</h3>
      <ul className={LIST_CARD}>
        <SwitchRow label="Process my mic" testId="live-dsp-on" on={d.on} onChange={(on) => setLiveDsp({ on })}
          hint={d.on ? 'What the stream hears and your recording keep is processed the same way.' : 'Off: your mic goes out as captured.'} />
        <LiveMeterBars />
        <SwitchRow label="Noise gate" testId="live-dsp-gate" on={d.gate} disabled={off} onChange={(gate) => setLiveDsp({ gate })} hint="Turns the room down between words." />
        <li className="px-3 py-2.5">
          <label className="flex items-baseline justify-between text-[13px]" htmlFor="live-gate-threshold">
            <span>Gate threshold</span><span className="tabular-nums text-[#4A4E55]">{d.gateDb} dB</span>
          </label>
          <input id="live-gate-threshold" type="range" min={GATE_MIN_DB} max={GATE_MAX_DB} step={1} value={d.gateDb} disabled={off || !d.gate}
            onChange={(e) => setLiveDsp({ gateDb: Number(e.currentTarget.value) })} className="h-6 w-full cursor-pointer accent-black disabled:opacity-60" />
        </li>
        <Choice<LiveEq> label="EQ" value={d.eq} disabled={off} onChange={(eq) => setLiveDsp({ eq })} options={LIVE_EQS.map((id) => ({ id, label: EQ_LABEL[id] }))} />
        <SwitchRow label="De-ess" on={d.deess} disabled={off || lite} onChange={(deess) => setLiveDsp({ deess })} hint="Softens sharp S sounds." />
        <Choice<CompChoice> label="Compressor" value={d.comp} disabled={off} onChange={(comp) => setLiveDsp({ comp })} options={COMP_CHOICES.map((id) => ({ id, label: COMP_LABEL[id] }))} />
        <SwitchRow label="Limiter" on={d.limiter} disabled={off} onChange={(limiter) => setLiveDsp({ limiter })} hint="Never louder than -1 dB, so nothing clips." />
        <Choice<LiteChoice> label="Low-CPU mode" value={d.lite} disabled={off} onChange={(lite) => setLiveDsp({ lite })} options={(['auto', 'on', 'off'] as const).map((id) => ({ id, label: LITE_LABEL[id] }))} />
      </ul>
      <div role="status" aria-live="polite" className="space-y-1 px-1 text-[12px] leading-snug text-[#4A4E55]">
        {s.plan.notes.map((n) => <p key={n} data-testid={`live-note-${n}`}>{NOTE[n]}</p>)}
        {lite && !s.plan.notes.length && <p>Low-CPU mode: EQ, compressor and limiter only.</p>}
        {s.waiting && <p>Click anywhere in the studio to start your sound processing.</p>}
        {late && <p>The stream has it now; your recording has it from the next take.</p>}
        <p>Kept for this microphone on this computer.</p>
      </div>
    </section>
  );
}
