'use client';

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Pipette } from 'lucide-react';
import { CURVE_CHANNELS, curveTable, DEFAULT_SECONDARY, SECONDARY_LIMITS, WHEELS, type CurveChannel, type CurvePoint, type Grade, type Secondary, type Wheel, type WheelKey } from '@/lib/edit/grade';
import type { Picture } from '@/lib/edit/picture';
import { FOCUS, RANGE } from '@/components/tape/ui';
import { Segments } from '@/components/tape/Segments';
import type { Editor } from '../editor';
import { ROW, ROW_LABEL, ROW_VALUE, Section, SliderRow, TOOL_BTN, signed, type PictureTarget } from './controls';
import { pictureUi, usePictureUi } from './pictureUi';

/**
 * Grading after the basic colour and the look (lib/edit/grade.ts), in the order of Premiere's Lumetri panel: Curves,
 * Color Wheels, HSL Secondary. The wheels are Resolve's Lift / Gamma / Gain (drag in a wheel to push shadows,
 * midtones or highlights toward a colour; the slider under each makes them darker or brighter). Curves are
 * Lumetri's RGB curves: master and one per channel, click to add a point, drag it, double-click to remove it. The
 * HSL secondary picks a hue range (or a colour clicked in the picture, like Lumetri's eyedropper) and shifts only
 * that range. The export draws the same curves, wheels and secondary (backend services/export/gradeFilter.ts).
 * Everything starts off; double-click any control to put it back.
 */

const withGrade = (p: Picture, patch: Partial<Grade>): Picture => ({ ...p, grade: { ...p.grade, ...patch } });
const WHEEL_LABEL: Record<WheelKey, string> = { lift: 'Lift (shadows)', gamma: 'Gamma (midtones)', gain: 'Gain (highlights)' };
const WHEEL_NAME: Record<WheelKey, string> = { lift: 'Lift', gamma: 'Gamma', gain: 'Gain' };
const WHEEL_RANGE: Record<WheelKey, string> = { lift: 'shadows', gamma: 'midtones', gain: 'highlights' };
const NO_WHEEL: Wheel = { h: 0, a: 0, l: 0 };
const PAD = 76;

function WheelPad({ label, wheel, onMove, onDone, testId }: { label: string; wheel: Wheel; onMove: (w: Wheel) => void; onDone: () => void; testId: string }) {
  const moving = useRef(false);
  const set = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - box.left - box.width / 2) / (box.width / 2);
    const y = (e.clientY - box.top - box.height / 2) / (box.height / 2);
    const h = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
    onMove({ ...wheel, h: Math.round(h), a: Math.round(Math.min(1, Math.hypot(x, y)) * 100) / 100 });
  };
  const a = (wheel.h * Math.PI) / 180;
  return (
    <div role="slider" tabIndex={0} aria-label={`${label} colour`} aria-valuetext={wheel.a ? `${Math.round(wheel.a * 100)}% toward hue ${wheel.h}` : 'none'} aria-valuenow={Math.round(wheel.a * 100)} data-testid={testId}
      className={`relative touch-none rounded-full border-[1.5px] border-black ${FOCUS}`} style={{ width: PAD, height: PAD, background: 'radial-gradient(circle, #fff 0%, rgba(255,255,255,0.15) 70%), conic-gradient(red, yellow, lime, cyan, blue, magenta, red)' }}
      onPointerDown={(e) => { moving.current = true; e.currentTarget.setPointerCapture(e.pointerId); set(e); }}
      onPointerMove={(e) => { if (moving.current) set(e); }}
      onPointerUp={() => { if (moving.current) { moving.current = false; onDone(); } }}
      onDoubleClick={() => { onMove({ ...wheel, a: 0 }); onDone(); }}
      onKeyDown={(e) => { const d = { ArrowUp: 0.05, ArrowDown: -0.05 }[e.key]; if (d) { e.preventDefault(); onMove({ ...wheel, a: Math.min(1, Math.max(0, Math.round((wheel.a + d) * 100) / 100)) }); onDone(); } }}>
      <span aria-hidden className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-black bg-white" style={{ left: `${50 + 50 * wheel.a * Math.sin(a)}%`, top: `${50 - 50 * wheel.a * Math.cos(a)}%` }} />
    </div>
  );
}

function Wheels({ target }: { target: PictureTarget }) {
  const p = target.picture;
  const move = (k: WheelKey, w: Wheel) => target.preview(withGrade(p, { [k]: w }));
  return (
    <div className="grid grid-cols-3 gap-2" data-testid="grade-wheels">
      {WHEELS.map((k) => {
        const w = p.grade?.[k] ?? NO_WHEEL;
        return (
          <div key={k} className="flex flex-col items-center gap-1.5">
            <span className="text-center text-[12px] leading-tight text-[#4A4E55]">{WHEEL_NAME[k]}<br />({WHEEL_RANGE[k]})</span>
            <WheelPad label={WHEEL_LABEL[k]} wheel={w} testId={`grade-wheel-${k}`} onMove={(next) => move(k, next)} onDone={() => target.settle(`Changed ${target.name}’s ${k}`)} />
            {/* Resolve's master wheel: the level sits under its wheel, as wide as it, named, with its value. */}
            <div className="flex flex-col items-stretch gap-1" style={{ width: PAD }}>
              <span className="flex justify-between text-[12px] text-[#4A4E55]"><span>Level</span><span className="tabular-nums text-black">{signed(w.l)}</span></span>
              <input type="range" min={-1} max={1} step={0.02} value={w.l} aria-label={`${WHEEL_LABEL[k]} level`} aria-valuetext={signed(w.l)} data-testid={`grade-level-${k}`}
                onChange={(e) => move(k, { ...w, l: Number(e.target.value) })} onPointerUp={() => target.settle(`Changed ${target.name}’s ${k}`)} onKeyUp={() => target.settle(`Changed ${target.name}’s ${k}`)}
                onDoubleClick={() => target.set(withGrade(p, { [k]: { ...w, l: 0 } }), `Reset ${target.name}’s ${k}`)} className={`${RANGE} w-full`} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

const CURVE_SIZE = 168;
const CURVE_COLOUR: Record<CurveChannel, string> = { m: '#0B0A0A', r: '#E5332A', g: '#1F9D3A', b: '#2D5BE3' };
const CURVE_NAME: Record<CurveChannel, string> = { m: 'Master', r: 'Red', g: 'Green', b: 'Blue' };
const LINE: CurvePoint[] = [[0, 0], [1, 1]];

function CurveEditor({ target }: { target: PictureTarget }) {
  const [ch, setCh] = useState<CurveChannel>('m');
  const drag = useRef<number | null>(null);
  const p = target.picture;
  const points = p.grade?.curves?.[ch] ?? LINE;
  const put = (next: CurvePoint[]) => target.preview(withGrade(p, { curves: { ...p.grade?.curves, [ch]: next } }));
  const at = (e: PointerEvent<SVGSVGElement>): CurvePoint => {
    const box = e.currentTarget.getBoundingClientRect();
    const r = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000;
    return [r((e.clientX - box.left) / box.width), r(1 - (e.clientY - box.top) / box.height)];
  };
  const down = (e: PointerEvent<SVGSVGElement>) => {
    const q = at(e);
    let i = points.findIndex(([x, y]) => Math.hypot(x - q[0], y - q[1]) < 0.06);
    let next = points;
    if (i < 0) { next = [...points, q].sort((a, b) => a[0] - b[0]); i = next.indexOf(q); put(next); }
    drag.current = i;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const i = drag.current;
    if (i === null) return;
    const q = at(e);
    const lo = i === 0 ? 0 : points[i - 1][0] + 0.01;
    const hi = i === points.length - 1 ? 1 : points[i + 1][0] - 0.01;
    // The end points stay at the ends; they move up and down only.
    const x = i === 0 ? 0 : i === points.length - 1 ? 1 : Math.min(hi, Math.max(lo, q[0]));
    put(points.map((pt, j) => (j === i ? [x, q[1]] : pt)));
  };
  const up = () => { if (drag.current !== null) { drag.current = null; target.settle(`Changed ${target.name}’s ${CURVE_NAME[ch].toLowerCase()} curve`); } };
  const remove = (i: number) => { if (i > 0 && i < points.length - 1) target.set(withGrade(p, { curves: { ...p.grade?.curves, [ch]: points.filter((_, j) => j !== i) } }), 'Removed a curve point'); };
  const table = curveTable(points);
  const path = table.map((v, i) => `${i === 0 ? 'M' : 'L'}${((i / 255) * CURVE_SIZE).toFixed(1)},${(CURVE_SIZE - (v / 255) * CURVE_SIZE).toFixed(1)}`).join(' ');
  return (
    <div className="space-y-2" data-testid="grade-curves">
      <Segments label="Curve" value={ch} options={CURVE_CHANNELS.map((c) => ({ id: c, label: CURVE_NAME[c], testId: `grade-curve-${c}` }))} onPick={setCh} />
      <svg width={CURVE_SIZE} height={CURVE_SIZE} viewBox={`0 0 ${CURVE_SIZE} ${CURVE_SIZE}`} role="img" aria-label={`${CURVE_NAME[ch]} curve: click to add a point, drag to move, double-click a point to remove it`} data-testid="grade-curve-pad"
        className="touch-none rounded-[10px] border-[1.5px] border-black bg-[#F6F7F8]" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        {[0.25, 0.5, 0.75].map((g) => <g key={g} stroke="#D5D8DC" strokeWidth="1"><line x1={g * CURVE_SIZE} y1="0" x2={g * CURVE_SIZE} y2={CURVE_SIZE} /><line x1="0" y1={g * CURVE_SIZE} x2={CURVE_SIZE} y2={g * CURVE_SIZE} /></g>)}
        <line x1="0" y1={CURVE_SIZE} x2={CURVE_SIZE} y2="0" stroke="#C9CDD2" strokeDasharray="3 3" />
        <path d={path} fill="none" stroke={CURVE_COLOUR[ch]} strokeWidth="2" />
        {points.map(([x, y], i) => <circle key={i} cx={x * CURVE_SIZE} cy={CURVE_SIZE - y * CURVE_SIZE} r="5" fill="#fff" stroke={CURVE_COLOUR[ch]} strokeWidth="2" onDoubleClick={() => remove(i)} />)}
      </svg>
    </div>
  );
}

const SECONDARY_ROWS: Array<{ key: keyof Secondary; label: string; step: number; show: (v: number) => string }> = [
  { key: 'width', label: 'Range', step: 1, show: (v) => `${Math.round(v)}°` },
  { key: 'soft', label: 'Softness', step: 1, show: (v) => `${Math.round(v)}°` },
  { key: 'dh', label: 'Hue shift', step: 1, show: (v) => `${v > 0 ? '+' : ''}${Math.round(v)}°` },
  { key: 'ds', label: 'Saturation', step: 0.02, show: signed },
  { key: 'dl', label: 'Lightness', step: 0.02, show: signed },
];

/** The hue of a colour (0..1 RGB), degrees. */
function hueOf([r, g, b]: [number, number, number]): number | null {
  const max = Math.max(r, g, b); const min = Math.min(r, g, b); const d = max - min;
  if (d < 0.04) return null;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return Math.round(((h * 60) + 360) % 360);
}

function SecondaryControls({ editor, target }: { editor: Editor; target: PictureTarget }) {
  const p = target.picture;
  // The range picked is kept here until a shift makes it a setting (a range that shifts nothing is not stored).
  const [draft, setDraft] = useState<Secondary>(DEFAULT_SECONDARY);
  const s = p.grade?.hsl ?? draft;
  const ui = usePictureUi();
  const picking = ui.tool?.kind === 'hue' && ui.tool.personId === target.personId;
  useEffect(() => {
    if (!picking) return;
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); pictureUi.setTool(null); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [picking]);
  const change = (next: Secondary) => { setDraft(next); target.preview(withGrade(p, { hsl: next })); };
  const pick = () => {
    if (picking) { pictureUi.setTool(null); return; }
    editor.player.pause();
    pictureUi.setTool({ kind: 'hue', personId: target.personId, picture: target.kind, src: target.here, onPick: (rgb) => {
      const h = hueOf(rgb);
      pictureUi.setTool(null);
      if (h === null) { editor.store.say('That spot has almost no colour. Click something colourful.'); return; }
      const next = { ...s, hue: h };
      setDraft(next);
      target.set(withGrade(p, { hsl: next }), `Picked a colour range for ${target.name}`);
    } });
  };
  return (
    <div className="space-y-2" data-testid="grade-hsl">
      <div className="flex items-center gap-2">
        <button type="button" className={TOOL_BTN} aria-pressed={picking} onClick={pick} data-testid="grade-hsl-pick"><Pipette size={14} aria-hidden /> Pick a colour</button>
        <span aria-hidden className="h-6 w-6 rounded-full border-[1.5px] border-black" style={{ background: `hsl(${s.hue} 80% 50%)` }} />
      </div>
      {picking && <p role="status" className="rounded-[10px] bg-[#F4FBD0] px-2.5 py-1.5 text-[12px] text-black">Click the colour to change in {target.name}’s picture. Esc to stop.</p>}
      <label className={ROW}>
        <span className={ROW_LABEL}>Hue</span>
        {/* The same slider as every row; the hue scale is a strip under it (Lumetri draws its hue bar beside the control, not as the thumb's track). */}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <input type="range" min={SECONDARY_LIMITS.hue[0]} max={359} step={1} value={s.hue} aria-label="Hue range middle" aria-valuetext={`${s.hue} degrees`} data-testid="grade-hsl-hue"
            onChange={(e) => change({ ...s, hue: Number(e.target.value) })} onPointerUp={() => target.settle('Changed the colour range')} onKeyUp={() => target.settle('Changed the colour range')}
            className={`${RANGE} w-full`} />
          <span aria-hidden className="mx-[7px] h-1 rounded-full" style={{ background: 'linear-gradient(90deg, red, yellow, lime, cyan, blue, magenta, red)' }} />
        </span>
        <span className={ROW_VALUE}>{s.hue}°</span>
      </label>
      {SECONDARY_ROWS.map((r) => (
        <SliderRow key={r.key} label={r.label} testId={`grade-hsl-${r.key}`} value={s[r.key]} min={SECONDARY_LIMITS[r.key][0]} max={SECONDARY_LIMITS[r.key][1]} step={r.step} show={r.show}
          onChange={(v) => change({ ...s, [r.key]: v })} onDone={() => target.settle(`Changed the ${r.label.toLowerCase()} of ${target.name}’s colour range`)}
          onReset={() => { const next = { ...s, [r.key]: DEFAULT_SECONDARY[r.key] }; setDraft(next); target.set(withGrade(p, { hsl: next }), `Reset ${r.label.toLowerCase()}`); }} />
      ))}
    </div>
  );
}

export function GradeSection({ editor, target }: { editor: Editor; target: PictureTarget }) {
  const p = target.picture;
  const reset = p.grade ? <button type="button" className="text-[12px] font-medium underline" data-testid="grade-reset" onClick={() => { const next = { ...p }; delete next.grade; target.set(next, `Reset ${target.name}’s grade`); }}>Reset</button> : undefined;
  return (
    <Section title="Grade" aside={reset}>
      <p className="text-[12px] leading-snug text-[#4A4E55]">Curves, colour wheels and one colour range, after Colour and Look, as in Premiere’s Lumetri and Resolve.</p>
      <CurveEditor target={target} />
      <Wheels target={target} />
      <h4 className="pt-1 text-[12px] font-semibold">Colour range (HSL secondary)</h4>
      <SecondaryControls editor={editor} target={target} />
    </Section>
  );
}
