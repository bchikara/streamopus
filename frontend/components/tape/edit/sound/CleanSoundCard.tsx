'use client';

import { Loader2, Sparkles } from 'lucide-react';
import { amountHint, cleanLine, cleanOn, editCleanAmount } from '@/lib/edit/cleanSound';
import { Switch } from '../../settings/parts';
import type { Editor } from '../editor';
import { CleanAmountSlider } from './CleanAmountSlider';
import { useCleanState } from './useCleanSound';

/**
 * Sound clean-up, at the top of the Sound panel. Descript's Studio Sound and
 * Riverside's Magic Audio pattern: one switch in place, the preview follows
 * it, and the work happens in the background with a calm inline line
 * (Vercel/GitHub job status) that ends in a resolved state; editing is never
 * blocked and the original keeps playing until the cleaned copy is ready.
 * Strength is a 10-100% slider, as Descript's Studio Sound intensity and
 * Adobe Podcast Enhance's strength: 40% is the old Light and 80% the old
 * Strong (same sound). Adobe Podcast users report much of such a slider
 * sounds alike, so the line under it says what the chosen range does, and it
 * snaps to tens (each step is a copy made on the server). It applies on
 * release, not while dragging. Turning it off is the before/after comparison.
 * One person can have their own strength in the People panel (sound/RepairRow.tsx).
 */

const TONE: Record<string, string> = { working: 'text-[#4A4E55]', ready: 'text-black', failed: 'text-[#4A4E55]', none: '' };

export function CleanSoundCard({ editor }: { editor: Editor }) {
  const { store } = editor;
  const doc = store.doc;
  const on = cleanOn(doc);
  const amount = editCleanAmount(doc.audio);
  const state = useCleanState();
  const line = state.offline ? { text: 'Cannot reach Cue to prepare the clean sound. The preview plays the original for now.', tone: 'failed' as const } : cleanLine(state.views, on);

  const setOn = (next: boolean) => store.commit({ ...doc, audio: { ...doc.audio, enhance: next } }, next ? 'Turned sound clean-up on' : 'Turned sound clean-up off');
  const setAmount = (next: number) => {
    if (next === amount) return;
    const { enhanceLevel: _old, ...rest } = store.doc.audio;
    store.commit({ ...store.doc, audio: { ...rest, enhanceAmount: next } }, `Set sound clean-up to ${next}%`);
  };

  return (
    <section aria-label="Sound clean-up" data-testid="clean-sound" data-on={on} className="rounded-[16px] border-[1.5px] border-black bg-white px-3 py-3">
      <div className="flex items-start gap-3">
        <Sparkles size={16} className="mt-0.5 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold leading-tight">Clean up voices</p>
          <p className="mt-0.5 text-[12px] leading-snug text-[#4A4E55]">Removes background noise, hum and hiss from each person and evens out their levels. Heard here and in every export.</p>
        </div>
        <span data-testid="clean-sound-switch"><Switch label="Clean up voices" on={on} onChange={setOn} /></span>
      </div>
      {on && (
        <div className="mt-3 space-y-2 pl-7">
          <CleanAmountSlider label="Strength" ariaLabel="Clean-up strength for everyone" amount={amount} onCommit={setAmount} testId="clean-sound-strength" />
          <p className="text-[12px] leading-snug text-[#4A4E55]">{amountHint(amount)}</p>
          <p role="status" aria-live="polite" data-testid="clean-sound-status" data-tone={line.tone} className={`flex items-center gap-1.5 text-[12px] font-medium leading-snug ${TONE[line.tone]}`}>
            {line.tone === 'working' && <Loader2 size={12} className="shrink-0 animate-spin" aria-hidden />}
            {line.text}
          </p>
        </div>
      )}
    </section>
  );
}
