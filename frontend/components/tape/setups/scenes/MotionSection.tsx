'use client';

import { Play } from 'lucide-react';
import type { Layer } from '@/lib/stage/scene';
import { MOTION_LABEL, MOTION_LIMITS, MOTION_STYLES, readMotion, type Motion, type MotionStyle } from '@/lib/stage/motion';
import { FIELD, LABEL, type Edit } from './SourceFields';

/**
 * A graphic's in and out animation. Pattern: OBS's per-source Show and Hide
 * transitions and vMix's title In/Out, a style and a length per graphic,
 * with a replay button instead of a timeline. It plays when the scene goes
 * on air and when the Show panel puts the layer on or off air, identically in
 * the studio and the stream (lib/stage/motion.ts).
 */

/** Sources drawn as graphics (frontend mirror of the backend's ANIMATED list). */
export const ANIMATABLE: readonly Layer['type'][] = ['image', 'slideshow', 'video', 'text', 'color', 'web', 'widget'];

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';

function StyleSelect({ label, value, text, onChange }: { label: string; value: MotionStyle; text: boolean; onChange: (v: MotionStyle) => void }) {
  return (
    <label className={LABEL}>{label}
      <select value={value} onChange={(e) => onChange(e.target.value as MotionStyle)} className={`${FIELD} mt-0.5`}>
        {MOTION_STYLES.filter((s) => s !== 'type' || text).map((s) => <option key={s} value={s}>{MOTION_LABEL[s]}</option>)}
      </select>
    </label>
  );
}

export function MotionSection({ layer, preview, commit }: { layer: Layer; preview: Edit; commit: Edit }) {
  const m: Motion = readMotion(layer.props) ?? { in: 'none', out: 'none', ms: MOTION_LIMITS.defaultMs, delay: 0 };
  const isText = layer.type === 'text';
  const set = (props: Layer['props']) => commit({ props: { motionIn: m.in, motionOut: m.out, motionMs: m.ms, motionDelay: m.delay, ...props } });
  const on = m.in !== 'none' || m.out !== 'none';
  // Replays the in animation in the editor: a time stamp the server never stores (it keeps saved props only).
  const replay = () => preview({ props: { motionShownAt: Date.now() } });
  const num = (k: 'motionMs' | 'motionDelay', label: string, value: number, min: number, max: number) => (
    <label className={LABEL}>{label}
      <input type="number" step={50} min={min} max={max} value={value} onChange={(e) => e.target.value !== '' && preview({ props: { [k]: Math.min(max, Math.max(min, Number(e.target.value))) } })} onBlur={() => commit({})} className={`${FIELD} mt-0.5`} />
    </label>
  );
  return (
    <>
      <div className="grid grid-cols-2 gap-2">
        <StyleSelect label="In" value={m.in} text={isText} onChange={(v) => set({ motionIn: v })} />
        <StyleSelect label="Out" value={m.out === 'type' && !isText ? 'none' : m.out} text={isText} onChange={(v) => set({ motionOut: v })} />
        {on && num('motionMs', 'Length (ms)', m.ms, MOTION_LIMITS.minMs, MOTION_LIMITS.maxMs)}
        {on && num('motionDelay', 'Delay (ms)', m.delay, 0, MOTION_LIMITS.maxDelay)}
      </div>
      {on && <button type="button" onClick={replay} className={`flex w-full items-center justify-center gap-1.5 rounded-full border-[1.5px] border-black bg-white py-1.5 text-[13px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`}><Play size={13} /> Play the in animation</button>}
      <p className="text-[12px] leading-snug text-[#6B6F76]">{on ? 'Plays when this scene goes on air and when you show or hide it from the Show panel, the same in the studio and on the stream.' : 'Pick how it comes on and goes off.'}</p>
    </>
  );
}
