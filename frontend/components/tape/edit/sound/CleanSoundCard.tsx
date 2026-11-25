'use client';

import { Loader2, Sparkles } from 'lucide-react';
import { amountHint, cleanLine, cleanOn, editCleanAmount, modeOf, type CleanMode } from '@/lib/edit/cleanSound';
import type { EditDoc } from '@/lib/edit/doc';
import { FOCUS } from '@/components/tape/ui';
import { Switch } from '../../settings/parts';
import type { Editor } from '../editor';
import { CleanAmountSlider } from './CleanAmountSlider';
import { setHearOriginal, useCleanState, useHearOriginal } from './useCleanSound';

/**
 * Studio sound, at the top of the Sound panel. Descript's Studio Sound and
 * Riverside's Magic Audio pattern: one switch in place, the preview follows
 * it, and the work happens in the background with a calm inline line
 * (Vercel/GitHub job status) that ends in a resolved state; editing is never
 * blocked and the original keeps playing until the processed copy is ready.
 *
 * Studio sound (the default when first turned on) runs the whole voice chain
 * on the server (backend services/cleanSound/studio.ts); "Noise only" is the
 * older noise removal on its own, for people who want the voice untouched
 * otherwise. Strength 0-100% as Descript's Studio Sound intensity and Adobe
 * Podcast Enhance's strength: it blends the processed voice with the original,
 * 0 is the recording as it was, 60% by default (users distrust over-processed
 * voices, so the default is the subtle side). It snaps to tens (each step is a
 * copy made on the server) and applies on release. "Hear: Processed / Original"
 * is the A/B compare while listening (Adobe Podcast's before/after toggle); it
 * changes only the preview, never the edit.
 * One person can have their own strength in the People panel (sound/RepairRow.tsx).
 */

const TONE: Record<string, string> = { working: 'text-[#4A4E55]', ready: 'text-black', failed: 'text-[#4A4E55]', none: '' };
const PILL = `rounded-full px-3 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] aria-checked:bg-black aria-checked:text-white aria-pressed:bg-black aria-pressed:text-white ${FOCUS}`;
const GROUP = 'inline-flex gap-0.5 rounded-full border-[1.5px] border-black bg-white p-0.5';

const MODES: Array<{ id: CleanMode; label: string }> = [{ id: 'studio', label: 'Studio sound' }, { id: 'clean', label: 'Noise only' }];

function withMode(audio: EditDoc['audio'], mode: CleanMode): EditDoc['audio'] {
  const { enhanceMode: _old, ...rest } = audio;
  return mode === 'studio' ? { ...rest, enhanceMode: 'studio' } : rest;
}

function ModePick({ editor }: { editor: Editor }) {
  const { store } = editor;
  const mode = modeOf(store.doc.audio);
  const pick = (next: CleanMode) => {
    if (next !== mode) store.commit({ ...store.doc, audio: withMode(store.doc.audio, next) }, next === 'studio' ? 'Switched to studio sound' : 'Switched to noise removal only');
  };
  return (
    <div role="radiogroup" aria-label="Processing" data-testid="clean-sound-mode" className={GROUP}>
      {MODES.map((m) => (
        <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} className={PILL} onClick={() => pick(m.id)}>{m.label}</button>
      ))}
    </div>
  );
}

/** A/B: the preview plays the processed voices or the originals; the edit is not changed. */
function Compare() {
  const original = useHearOriginal();
  return (
    <div className="flex items-center gap-2.5 text-[12px] text-[#4A4E55]">
      <span className="w-16 shrink-0">Hear</span>
      <div role="group" aria-label="Compare with the original" data-testid="clean-sound-compare" className={GROUP}>
        <button type="button" aria-pressed={!original} className={PILL} onClick={() => setHearOriginal(false)}>Processed</button>
        <button type="button" aria-pressed={original} className={PILL} onClick={() => setHearOriginal(true)}>Original</button>
      </div>
    </div>
  );
}

export function CleanSoundCard({ editor }: { editor: Editor }) {
  const { store } = editor;
  const doc = store.doc;
  const on = cleanOn(doc);
  const mode = modeOf(doc.audio);
  const amount = editCleanAmount(doc.audio);
  const state = useCleanState();
  const original = useHearOriginal();
  const line = state.offline ? { text: 'Cannot reach Cue to prepare the sound. The preview plays the original for now.', tone: 'failed' as const } : cleanLine(state.views, on, mode);

  // First time on: Studio sound. Turned on again later: whatever was picked before.
  const setOn = (next: boolean) => {
    const audio = next && doc.audio.enhance === undefined ? withMode(doc.audio, 'studio') : doc.audio;
    store.commit({ ...doc, audio: { ...audio, enhance: next } }, next ? 'Turned studio sound on' : 'Turned studio sound off');
  };
  const setAmount = (next: number) => {
    if (next === amount) return;
    const { enhanceLevel: _old, ...rest } = store.doc.audio;
    store.commit({ ...store.doc, audio: { ...rest, enhanceAmount: next } }, `Set ${mode === 'studio' ? 'studio sound' : 'noise removal'} to ${next}%`);
  };

  return (
    <section aria-label="Studio sound" data-testid="clean-sound" data-on={on} data-mode={mode} className="rounded-[16px] border-[1.5px] border-black bg-white px-3 py-3">
      <div className="flex items-start gap-3">
        <Sparkles size={16} className="mt-0.5 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold leading-tight">Studio sound</p>
          <p className="mt-0.5 text-[12px] leading-snug text-[#4A4E55]">One click for clearer voices: removes noise and echo, softens harsh S sounds, adds presence and evens out levels. Heard here and in every export.</p>
        </div>
        <span data-testid="clean-sound-switch"><Switch label="Studio sound" on={on} onChange={setOn} /></span>
      </div>
      {on && (
        <div className="mt-3 space-y-2 pl-7">
          <ModePick editor={editor} />
          <CleanAmountSlider label="Strength" ariaLabel={mode === 'studio' ? 'Studio sound strength for everyone' : 'Noise removal strength for everyone'} amount={amount} onCommit={setAmount} testId="clean-sound-strength" />
          <p className="text-[12px] leading-snug text-[#4A4E55]">{amountHint(amount, mode)}</p>
          <Compare />
          <p role="status" aria-live="polite" data-testid="clean-sound-status" data-tone={line.tone} className={`flex items-center gap-1.5 text-[12px] font-medium leading-snug ${TONE[line.tone]}`}>
            {line.tone === 'working' && !original && <Loader2 size={12} className="shrink-0 animate-spin" aria-hidden />}
            {original ? 'Playing the original sound for comparison.' : line.text}
          </p>
        </div>
      )}
    </section>
  );
}
