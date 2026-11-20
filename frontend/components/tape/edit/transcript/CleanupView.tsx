'use client';

import { useDeferredValue, useEffect, useMemo } from 'react';
import { longSilences, type CleanupOptions } from '@/lib/edit/cleanup';
import type { EditDoc } from '@/lib/edit/doc';
import type { TextWord, WordMap } from '@/lib/edit/text';
import { BTN_SECONDARY, FOCUS } from '@/components/tape/ui';
import { SuggestionGroup } from './SuggestionGroup';
import { MIN_SILENCE_FLOOR_SEC, type CleanupState } from './useCleanup';

/**
 * Clean up: filler words and long silences, found for review. Nothing is
 * removed until the person says so, and how aggressive it is stays in their
 * hands (the two sliders): the complaints about one-click clean-up in other
 * editors are cuts nobody could review and pauses squeezed until speech
 * sounds clipped (docs/editor/EDITOR_RESEARCH.txt, section 3).
 */

interface Props {
  cleanup: CleanupState;
  words: ReadonlyArray<TextWord>;
  doc: EditDoc;
  map: WordMap;
  duration?: number;
  minKeepSec?: number;
  onChange: (next: EditDoc, label: string) => void;
  onPlay: (sourceSec: number) => void;
  onSay: (text: string) => void;
}

function Slider({ label, value, min, max, step, onChange }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-2.5 text-[12px] text-[#4A4E55]">
      <span className="w-[118px] shrink-0">{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} aria-valuetext={`${value.toFixed(2).replace(/0$/, '')} seconds`} onChange={(e) => onChange(Number(e.target.value))} className={`h-1 min-w-0 flex-1 accent-black ${FOCUS}`} />
      <span className="w-11 shrink-0 text-right tabular-nums text-black">{value.toFixed(2).replace(/0$/, '')} s</span>
    </label>
  );
}

export function CleanupView({ cleanup, words, doc, map, duration, minKeepSec, onChange, onPlay, onSay }: Props) {
  const { status, found, look, minSilence, keepPause } = cleanup;
  useEffect(() => { if (status === 'idle') look(); }, [status, look]);
  // The sliders move at once; the lists and totals follow a beat later on a long take.
  const min = useDeferredValue(minSilence);
  const keep = useDeferredValue(Math.min(keepPause, Math.max(0, minSilence - 0.1)));
  const opts: CleanupOptions = useMemo(() => ({ duration, minKeepSec, keepPauseSec: keep }), [duration, minKeepSec, keep]);
  const silences = useMemo(() => longSilences(found?.silences ?? [], min), [found, min]);
  const fillers = found?.fillers ?? [];

  if (status === 'idle' || status === 'looking') return <p role="status" className="p-4 text-[14px] text-[#4A4E55]">Looking for filler words and silences…</p>;
  if (status === 'preparing') return <p role="status" className="p-4 text-[14px] text-[#4A4E55]">Reading the sound of this take. This takes a moment the first time.</p>;
  if (status === 'failed' || !found) {
    return (
      <div className="space-y-3 p-4">
        <p role="status" className="text-[14px] text-[#4A4E55]">Could not look for things to clean up right now.</p>
        <button type="button" className={BTN_SECONDARY} onClick={look}>Try again</button>
      </div>
    );
  }
  const shared = { words, doc, map, opts, onChange, onPlay, onSay };
  return (
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3" data-testid="cleanup-view">
      <SuggestionGroup title="Filler words" none={found.fillersSupported === false ? 'Filler words are found in English takes only, for now.' : 'No filler words found.'} items={fillers} {...shared} />
      <SuggestionGroup title="Silences" none={found.silencesSupported === false ? 'This take has no sound to measure.' : 'No silences that long.'} items={silences} {...shared}>
        <div className="space-y-2">
          <Slider label="Silences longer than" value={minSilence} min={MIN_SILENCE_FLOOR_SEC} max={5} step={0.1} onChange={cleanup.setMinSilence} />
          <Slider label="Leave a pause of" value={Math.min(keepPause, Math.max(0, minSilence - 0.1))} min={0} max={1} step={0.05} onChange={cleanup.setKeepPause} />
        </div>
      </SuggestionGroup>
      <p className="px-1 text-[12px] text-[#6B6F76]">Removed parts stay in the transcript, struck through, and can be restored one by one.</p>
    </div>
  );
}
