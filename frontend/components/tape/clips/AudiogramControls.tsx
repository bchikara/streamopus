'use client';

import { AUDIOGRAM_ASPECTS, AUDIOGRAM_LIME, SPEAKER_MAX, TITLE_MAX, type AudiogramAspect, type AudiogramStyle } from '@/lib/clips/audiogram';
import { FilePick } from '../setups/scenes/SourceFields';
import { INPUT, SEGMENT, SEGMENTED } from '../ui';

/**
 * An audiogram's look, one row per choice (Headliner's and Descript's
 * audiogram panels: shapes, background, waveform, text), every change saved
 * by itself like the rest of the review. No dialog, no Save button.
 */

export interface AudiogramChoices {
  /** The brand kit's colours, when the person has one. */
  brand: { background: string; accent: string } | null;
  /** The show's cover picture, when it has one. */
  cover: string | null;
}

interface Props {
  style: AudiogramStyle; locked: boolean; choices: AudiogramChoices;
  shown: AudiogramAspect; onShown: (a: AudiogramAspect) => void;
  onChange: (patch: Partial<AudiogramStyle>) => void;
}

const LABEL = 'text-[13px] text-[#4A4E55]';
const SWATCH = 'h-8 w-8 rounded-full border-[1.5px] border-black aria-pressed:ring-[3px] aria-pressed:ring-[#C7F000] aria-pressed:ring-offset-1 disabled:opacity-50';
const SHAPE_NAMES: Record<AudiogramAspect, string> = { '9:16': 'Vertical 9:16', '1:1': 'Square 1:1', '16:9': 'Wide 16:9' };

function Swatches({ label, value, options, locked, onPick }: { label: string; value: string; options: Array<{ name: string; color: string }>; locked: boolean; onPick: (c: string) => void }) {
  const known = options.some((o) => o.color.toUpperCase() === value.toUpperCase());
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
      {options.map((o) => (
        <button key={o.name} type="button" title={o.name} aria-label={o.name} aria-pressed={o.color.toUpperCase() === value.toUpperCase()} disabled={locked} onClick={() => onPick(o.color)} className={SWATCH} style={{ background: o.color }} />
      ))}
      <label className="inline-flex items-center gap-1.5 text-[13px]">
        <input type="color" aria-label={`${label}: your own colour`} value={value} disabled={locked} onChange={(e) => onPick(e.target.value)} className={`${SWATCH} cursor-pointer p-0 ${known ? '' : 'ring-[3px] ring-[#C7F000]'}`} />
        Own
      </label>
    </div>
  );
}

function ShapesRow({ style, locked, shown, onShown, onChange }: Pick<Props, 'style' | 'locked' | 'shown' | 'onShown' | 'onChange'>) {
  const toggle = (a: AudiogramAspect) => {
    const on = style.formats.includes(a);
    if (on && style.formats.length === 1) return;
    const next = AUDIOGRAM_ASPECTS.filter((x) => (x === a ? !on : style.formats.includes(x)));
    onChange({ formats: next });
    if (!on) onShown(a);
    else if (shown === a) onShown(next[0]);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className={LABEL}>Shapes</span>
      <div role="group" aria-label="Shapes" className={SEGMENTED}>
        {AUDIOGRAM_ASPECTS.map((a) => (
          <button key={a} type="button" data-shape={a} aria-pressed={style.formats.includes(a)} disabled={locked} onClick={() => toggle(a)} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`} title={SHAPE_NAMES[a]}>{a}</button>
        ))}
      </div>
      <span className="w-full text-[12px] text-[#6B6F76]">One file per shape. At least one stays on.</span>
    </div>
  );
}

function BackgroundRow({ style, locked, choices, onChange }: Pick<Props, 'style' | 'locked' | 'choices' | 'onChange'>) {
  const colours = [
    ...(choices.brand ? [{ name: 'Brand background', color: choices.brand.background }] : []),
    { name: 'Ink', color: '#121316' }, { name: 'White', color: '#FFFFFF' }, { name: 'Grey', color: '#F6F7F8' }, { name: 'Lime', color: AUDIOGRAM_LIME },
  ];
  return (
    <div className="space-y-2">
      <span className={LABEL}>Background</span>
      <Swatches label="Background colour" value={style.background} options={colours} locked={locked} onPick={(c) => onChange({ background: c, image: '' })} />
      <div className="flex flex-wrap items-center gap-2">
        {choices.cover && (
          <button type="button" aria-pressed={style.image === choices.cover} disabled={locked} onClick={() => onChange({ image: choices.cover ?? '' })} className={`${SEGMENT} border-[1.5px] border-black !px-3 !py-1 !text-[13px]`}>Show cover</button>
        )}
        {!locked && <FilePick accept="image/png,image/jpeg,image/webp" label={style.image && style.image !== choices.cover ? 'Change the picture' : 'Use a picture'} want="image" onFiles={(urls) => { if (urls[0]) onChange({ image: urls[0] }); }} />}
        {style.image && <button type="button" disabled={locked} onClick={() => onChange({ image: '' })} className="rounded px-1 text-[13px] font-medium underline underline-offset-4">Plain colour</button>}
      </div>
      <span className="block text-[12px] text-[#6B6F76]">{style.image ? 'The picture is darkened a little so the text and bars stay readable.' : 'PNG, JPG or WebP pictures work best.'}</span>
    </div>
  );
}

function WaveRow({ style, locked, choices, onChange }: Pick<Props, 'style' | 'locked' | 'choices' | 'onChange'>) {
  const colours = [
    { name: 'Lime', color: AUDIOGRAM_LIME },
    ...(choices.brand && choices.brand.accent.toUpperCase() !== AUDIOGRAM_LIME ? [{ name: 'Brand accent', color: choices.brand.accent }] : []),
    { name: 'White', color: '#FFFFFF' }, { name: 'Black', color: '#0A0A0A' },
  ];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className={LABEL}>Waveform</span>
        <div role="group" aria-label="Waveform" className={SEGMENTED}>
          {(['bars', 'line'] as const).map((w) => (
            <button key={w} type="button" data-wave={w} aria-pressed={style.wave === w} disabled={locked} onClick={() => onChange({ wave: w })} className={`${SEGMENT} !px-3 !py-1 !text-[13px]`}>{w === 'bars' ? 'Bars' : 'Line'}</button>
          ))}
        </div>
      </div>
      <Swatches label="Waveform colour" value={style.waveColor} options={colours} locked={locked} onPick={(c) => onChange({ waveColor: c })} />
    </div>
  );
}

function TextRow({ style, locked, onChange }: Pick<Props, 'style' | 'locked' | 'onChange'>) {
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="block space-y-1">
        <span className={LABEL}>Title</span>
        <input className={INPUT} value={style.title} maxLength={TITLE_MAX} disabled={locked} placeholder="The show's name" onChange={(e) => onChange({ title: e.target.value })} />
      </label>
      <label className="block space-y-1">
        <span className={LABEL}>Speaker</span>
        <input className={INPUT} value={style.speaker} maxLength={SPEAKER_MAX} disabled={locked} placeholder="Who is talking" onChange={(e) => onChange({ speaker: e.target.value })} />
      </label>
    </div>
  );
}

export function AudiogramControls(props: Props) {
  return (
    <div className="space-y-4" data-testid="audiogram-controls">
      <ShapesRow {...props} />
      <BackgroundRow {...props} />
      <WaveRow {...props} />
      <TextRow {...props} />
    </div>
  );
}
