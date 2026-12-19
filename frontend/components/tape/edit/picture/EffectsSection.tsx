'use client';

import { EFFECT_KEYS, type EffectKey } from '@/lib/edit/grade';
import { Section, SliderRow, percent, type PictureTarget } from './controls';

/**
 * Picture effects on one person's tile (lib/edit/grade.ts): blur, sharpen, glow and vignette, each one slider that
 * starts off, as Lumetri puts Sharpen and Vignette as single amounts and CapCut lists Blur and Glow as one-slider
 * effects. They apply to the whole tile after the colour and grade; the export draws the same (backend
 * services/export/gradeFilter.ts) and the preview draws them with the same maths (background/effects.ts).
 */

const LABEL: Record<EffectKey, string> = { blur: 'Blur', sharpen: 'Sharpen', glow: 'Glow', vignette: 'Vignette' };

export function EffectsSection({ target }: { target: PictureTarget }) {
  const p = target.picture;
  const fx = p.effects ?? {};
  return (
    <Section title="Effects">
      {EFFECT_KEYS.map((k) => (
        <SliderRow key={k} label={LABEL[k]} testId={`effect-${k}`} value={fx[k] ?? 0} min={0} max={1} step={0.02} show={percent}
          onChange={(v) => target.preview({ ...p, effects: { ...fx, [k]: v } })} onDone={() => target.settle(`Changed ${target.name}’s ${LABEL[k].toLowerCase()}`)}
          onReset={() => target.set({ ...p, effects: { ...fx, [k]: 0 } }, `Turned off ${target.name}’s ${LABEL[k].toLowerCase()}`)} />
      ))}
    </Section>
  );
}
