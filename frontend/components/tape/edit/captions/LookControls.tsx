'use client';

import { useId, type ReactNode } from 'react';
import { CAPTION_ANIMATIONS, yOf, type CaptionAnimation, type CaptionFormat, type CaptionLook } from '@/lib/edit/captionLook';
import { COLOR_TOKENS, FONTS, TOKEN_LABEL, brandColor, type Brand } from '@/lib/stage/brand';
import { FOCUS, SEGMENT, SEGMENTED } from '@/components/tape/ui';

/**
 * Every setting of the caption look, in the order Riverside's caption
 * inspector lists them (typeface, size, animation, colours, case, lines,
 * characters per line, position) with Submagic's words-per-line. Sliders
 * show live and become one undo step when let go.
 */

export interface LookEdit {
  look: CaptionLook;
  format: CaptionFormat;
  brand: Brand;
  /** A finished change: one undo step. */
  set: (patch: Partial<CaptionLook>, label: string) => void;
  /** A slider moving: shown, not yet an undo step. */
  live: (patch: Partial<CaptionLook>) => void;
  /** A slider let go. */
  done: (label: string) => void;
}

export const ANIMATION_LABEL: Record<CaptionAnimation, string> = { none: 'None', word: 'Highlight word', box: 'Box on word', karaoke: 'Karaoke fill', pop: 'Pop in', reveal: 'Word by word' };
const SELECT = `w-full rounded-[10px] border-[1.5px] border-black bg-white px-2 py-1.5 text-[13px] ${FOCUS}`;
const WEIGHTS: Array<[number, string]> = [[400, 'Regular'], [500, 'Medium'], [600, 'Semibold'], [700, 'Bold'], [800, 'Extra bold'], [900, 'Black']];

function Row({ label, children, id }: { label: string; children: ReactNode; id?: string }) {
  return (
    <div className="flex items-center gap-2 px-3 py-2">
      <label htmlFor={id} className="w-[84px] shrink-0 text-[12px] text-[#4A4E55]">{label}</label>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

/** `text` reads the value out with its unit; by default, how far along its range it is, as a percent. */
function Slider({ e, k, label, min, max, step, value, onValue, text }: { e: LookEdit; k: string; label: string; min: number; max: number; step: number; value: number; onValue: (v: number) => Partial<CaptionLook>; text?: (v: number) => string }) {
  const id = useId();
  const undoName = `Captions: ${label.replace(/ \(.*\)$/, '').toLowerCase()}`;
  return (
    <Row label={label} id={id}>
      <input id={id} type="range" min={min} max={max} step={step} value={value} aria-valuetext={text ? text(value) : `${Math.round(((value - min) / (max - min || 1)) * 100)}%`} data-testid={`caption-${k}`}
        onChange={(ev) => e.live(onValue(Number(ev.target.value)))}
        onPointerUp={() => e.done(undoName)} onKeyUp={() => e.done(undoName)} onBlur={() => e.done(undoName)}
        className={`w-full accent-black ${FOCUS}`} />
    </Row>
  );
}

function Choice<T extends string | number>({ label, options, value, onPick }: { label: string; options: Array<[T, string]>; value: T; onPick: (v: T) => void }) {
  return (
    <Row label={label}>
      <div role="radiogroup" aria-label={label} className={`${SEGMENTED} !p-0.5`}>
        {options.map(([v, text]) => <button key={String(v)} type="button" role="radio" aria-checked={value === v} onClick={() => onPick(v)} className={`${SEGMENT} flex-1 !px-1.5 !py-1 !text-[12px]`}>{text}</button>)}
      </div>
    </Row>
  );
}

function hexOf(v: string, brand: Brand): string {
  const c = brandColor(v, brand);
  return /^#[0-9a-f]{6}/i.test(c) ? c.slice(0, 7) : '#ffffff';
}

function ColorRow({ e, k, label, none }: { e: LookEdit; k: 'color' | 'highlight' | 'activeText' | 'box' | 'outline'; label: string; none?: boolean }) {
  const id = useId();
  const v = e.look[k];
  const token = v.startsWith('@') ? v.split(':')[0] : v === '' ? 'none' : 'custom';
  const alpha = /^#[0-9a-f]{8}$/i.test(v) ? v.slice(7) : '';
  return (
    <Row label={label} id={id}>
      <div className="flex items-center gap-1.5">
        <input id={id} type="color" aria-label={`${label} colour`} value={hexOf(v, e.brand)} disabled={v === ''} onChange={(ev) => e.live({ [k]: `${ev.target.value}${alpha}` })} onBlur={() => e.done(`Captions: ${label.toLowerCase()} colour`)} className={`h-8 w-9 shrink-0 cursor-pointer rounded-[8px] border-[1.5px] border-black bg-white p-0.5 disabled:opacity-40 ${FOCUS}`} />
        <select aria-label={`${label} from the brand`} value={token} className={SELECT} onChange={(ev) => {
          const pick = ev.target.value;
          const next = pick === 'none' ? '' : pick === 'custom' ? hexOf(v, e.brand) + alpha : pick;
          e.set({ [k]: next }, `Captions: ${label.toLowerCase()} colour`);
        }}>
          <option value="custom">Custom</option>
          {COLOR_TOKENS.map((c) => <option key={c} value={`@${c}`}>Brand {TOKEN_LABEL[c].toLowerCase()}</option>)}
          {none && <option value="none">None</option>}
        </select>
      </div>
    </Row>
  );
}

export function LookControls({ e }: { e: LookEdit }) {
  const { look, format } = e;
  const fontId = useId();
  const animId = useId();
  const weightId = useId();
  return (
    <div className="divide-y divide-[#E3E5E8] rounded-[16px] border-[1.5px] border-black bg-white">
      <Row label="Font" id={fontId}>
        <select id={fontId} value={look.font} className={SELECT} onChange={(ev) => e.set({ font: ev.target.value }, 'Captions: font')}>
          <option value="@heading">Brand heading</option>
          <option value="@body">Brand body</option>
          {FONTS.map((f) => <option key={f} value={f}>{f}</option>)}
        </select>
      </Row>
      <Row label="Weight" id={weightId}>
        <select id={weightId} value={look.weight} className={SELECT} onChange={(ev) => e.set({ weight: Number(ev.target.value) }, 'Captions: weight')}>
          {WEIGHTS.map(([w, n]) => <option key={w} value={w}>{n}</option>)}
        </select>
      </Row>
      <Slider e={e} k="size" label="Size" min={2} max={12} step={0.1} value={look.size} onValue={(size) => ({ size })} />
      <Row label="Animation" id={animId}>
        <select id={animId} value={look.animation} data-testid="caption-animation" className={SELECT} onChange={(ev) => e.set({ animation: ev.target.value as CaptionAnimation }, 'Captions: animation')}>
          {CAPTION_ANIMATIONS.map((a) => <option key={a} value={a}>{ANIMATION_LABEL[a]}</option>)}
        </select>
      </Row>
      <ColorRow e={e} k="color" label="Text" />
      <ColorRow e={e} k="highlight" label="Highlight" />
      {look.animation === 'box' && <ColorRow e={e} k="activeText" label="On highlight" />}
      <ColorRow e={e} k="box" label="Box" none />
      <ColorRow e={e} k="outline" label="Outline" />
      <Slider e={e} k="stroke" label="Outline width" min={0} max={0.3} step={0.01} value={look.stroke} onValue={(stroke) => ({ stroke })} />
      <Choice label="Shadow" options={[[1, 'On'], [0, 'Off']]} value={look.shadow ? 1 : 0} onPick={(v) => e.set({ shadow: v === 1 }, 'Captions: shadow')} />
      <Slider e={e} k="radius" label="Corners" min={0} max={0.6} step={0.02} value={look.radius} onValue={(radius) => ({ radius })} />
      <Choice label="Case" options={[['as-is', 'As said'], ['upper', 'ABC'], ['lower', 'abc']]} value={look.case} onPick={(v) => e.set({ case: v }, 'Captions: case')} />
      <Choice label="Position" options={[['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']]} value={look.place} onPick={(place) => { const y = { ...look.y }; delete y[format]; e.set({ place, y }, 'Captions: position'); }} />
      <Slider e={e} k="height" label="Height" min={0} max={100} step={1} value={yOf(look, format)} text={(v) => `${v}%`} onValue={(v) => ({ y: { ...look.y, [format]: v } })} />
      <Choice label="Align" options={[['left', 'Left'], ['center', 'Centre'], ['right', 'Right']]} value={look.align} onPick={(align) => e.set({ align }, 'Captions: align')} />
      <Choice label="Lines" options={[[1, 'One'], [2, 'Two']]} value={look.lines} onPick={(lines) => e.set({ lines }, 'Captions: lines')} />
      <Slider e={e} k="chars" label={`Letters a line (${look.maxChars})`} min={8} max={60} step={1} value={look.maxChars} text={(v) => `${v} letters`} onValue={(maxChars) => ({ maxChars })} />
      <Choice label="Words a line" options={[[0, 'Any'], [1, '1'], [2, '2'], [3, '3'], [5, '5']]} value={look.maxWords} onPick={(maxWords) => e.set({ maxWords }, 'Captions: words a line')} />
    </div>
  );
}
