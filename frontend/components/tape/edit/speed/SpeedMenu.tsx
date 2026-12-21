'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { Gauge, Pause } from 'lucide-react';
import { clipLength, spoken } from '@/lib/edit/doc';
import { clampFreeze, clampSpeed, MAX_FREEZE_SEC, MAX_SPEED, MIN_FREEZE_SEC, MIN_SPEED, speedLabel } from '@/lib/edit/clipTime';
import { CHECKBOX, FOCUS, MENU } from '@/components/tape/ui';
import { useFocusScope } from '@/lib/a11y/useFocusScope';
import { Portal } from '@/components/tape/Portal';
import type { Editor } from '../editor';
import { applyReverse, applySpeed, freezeAtPlayhead, setFreezeLength, speedTarget, timingNow } from './ops';

/**
 * Speed, reverse and freeze frame in the timeline toolbar.
 * Pattern (iMovie's clip speed controls, CapCut's Speed panel, Clipchamp's speed slider): the controls sit in a
 * small panel next to what they change and never block the edit; a few presets (0.5x, 1.5x, 2x, as iMovie and
 * the research in docs/editor/EDITOR_GAPS_RESEARCH.md item 12 list) plus a custom value from 0.25x to 4x, a
 * Reverse switch that says it drops the sound, and the result shown on the clip itself (a badge and its new
 * length on the timeline). Freeze frame is one press at the playhead (iMovie's Add Freeze Frame, 3 s), then
 * its length is set in the same panel. Speed ramps and curves are left out on purpose (weak need for talk).
 */

const PRESETS = [0.5, 1, 1.5, 2];
const TOOL = `inline-flex h-8 items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 text-[13px] font-medium hover:bg-[#F6F7F8] aria-expanded:bg-black aria-expanded:text-white ${FOCUS}`;
const PILL = `rounded-full border-[1.5px] border-black px-2.5 py-1 text-[13px] font-medium tabular-nums hover:bg-[#F6F7F8] aria-pressed:bg-black aria-pressed:text-white ${FOCUS}`;
const FIELD = `w-16 rounded-[10px] border-[1.5px] border-black px-2 py-1 text-[13px] tabular-nums outline-none ${FOCUS}`;

function NumberField({ value, min, max, step, label, onSet }: { value: number; min: number; max: number; step: number; label: string; onSet: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const send = () => { const v = Number(text); if (Number.isFinite(v) && v > 0 && v !== value) onSet(v); else setText(String(value)); };
  return (
    <input type="number" inputMode="decimal" min={min} max={max} step={step} value={text} aria-label={label} className={FIELD}
      onChange={(e) => setText(e.target.value)} onBlur={send} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } }} />
  );
}

/**
 * Where the panel goes: under the Speed button, or above it when the screen has no room below. Portalled, since the
 * editor's main area is overflow:hidden and cut the panel when the timeline toolbar sat low on the screen.
 */
function placeUnder(): CSSProperties {
  const r = document.querySelector('[data-testid="edit-speed"]')?.getBoundingClientRect();
  if (!r) return { left: 12, top: 12 };
  const left = Math.max(12, Math.min(r.left, window.innerWidth - 284));
  return r.bottom + 330 > window.innerHeight ? { left, bottom: window.innerHeight - r.top + 8 } : { left, top: r.bottom + 8 };
}

function Panel({ editor, onClose }: { editor: Editor; onClose: () => void }) {
  const [at] = useState(placeUnder);
  const ref = useFocusScope<HTMLDivElement>(true, onClose, { trap: false });
  // The slider shows where it is while it moves; the change is one undo step, made when it is let go.
  const [sliding, setSliding] = useState<number | null>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node) && !(e.target as HTMLElement).closest('[data-testid="edit-speed"]')) onClose(); };
    window.addEventListener('pointerdown', away);
    return () => window.removeEventListener('pointerdown', away);
  }, [onClose, ref]);
  const st = speedTarget(editor);
  if (!st) return null;
  const now = timingNow(editor, st);
  const freeze = st.freezeId ? editor.store.doc.clips.find((c) => c.id === st.freezeId) : undefined;
  return (
    <Portal>
    <div ref={ref} role="dialog" aria-label="Speed" data-testid="speed-panel" style={at}
      className={`${MENU} fixed z-[70] max-h-[calc(100dvh-24px)] w-[272px] overflow-y-auto !p-3`}>
      <p className="text-[12px] text-[#4A4E55]">For {st.name}</p>
      {freeze ? (
        <div className="mt-2 flex items-center gap-2 text-[13px]">
          <span className="font-semibold">Hold the picture for</span>
          <NumberField value={clipLength(freeze)} min={MIN_FREEZE_SEC} max={MAX_FREEZE_SEC} step={0.5} label="Freeze frame length in seconds" onSet={(v) => setFreezeLength(editor, freeze.id, clampFreeze(v))} />
          <span>s</span>
        </div>
      ) : (
        <>
          <div role="group" aria-label="Speed presets" className="mt-2 flex flex-wrap gap-1.5">
            {PRESETS.map((v) => (
              <button key={v} type="button" aria-pressed={now.speed === v} onClick={() => applySpeed(editor, v)} className={PILL}>{v === 1 ? 'Normal' : speedLabel(v)}</button>
            ))}
          </div>
          <label className="mt-2.5 flex items-center gap-2 text-[13px]">
            <span className="font-medium">Custom</span>
            <NumberField value={now.speed ?? 1} min={MIN_SPEED} max={MAX_SPEED} step={0.05} label={`Speed from ${MIN_SPEED} to ${MAX_SPEED} times`} onSet={(v) => applySpeed(editor, clampSpeed(v))} />
            <span>x</span>
          </label>
          <input type="range" min={MIN_SPEED} max={MAX_SPEED} step={0.05} value={sliding ?? now.speed ?? 1} aria-label="Speed" aria-valuetext={speedLabel(sliding ?? now.speed ?? 1)}
            onChange={(e) => setSliding(Number(e.target.value))}
            onPointerUp={() => { if (sliding !== null) applySpeed(editor, sliding); setSliding(null); }}
            onKeyUp={() => { if (sliding !== null) applySpeed(editor, sliding); setSliding(null); }}
            className={`mt-2 h-1 w-full accent-black ${FOCUS}`} />
          {sliding !== null && <p className="mt-1 text-[12px] tabular-nums">{speedLabel(sliding)}</p>}
          <label className="mt-2.5 flex items-start gap-2 text-[13px]">
            <input type="checkbox" checked={now.reverse} onChange={(e) => applyReverse(editor, e.target.checked)} className={`${CHECKBOX} mt-0.5`} data-testid="speed-reverse" />
            <span><span className="font-medium">Reverse</span><span className="block text-[12px] text-[#4A4E55]">Plays backwards, picture only (no sound or captions).</span></span>
          </label>
          <p className="mt-2 text-[12px] text-[#4A4E55]">Voices keep their pitch at any speed.</p>
        </>
      )}
    </div>
    </Portal>
  );
}

/** The Speed button with its panel, and the Freeze frame button. */
export function SpeedTools({ editor }: { editor: Editor }) {
  const [open, setOpen] = useState(false);
  const st = speedTarget(editor);
  return (
    <>
      <div className="relative">
        <button type="button" data-testid="edit-speed" aria-expanded={open} aria-haspopup="dialog" disabled={!st} onClick={() => setOpen((o) => !o)}
          title="Speed and reverse for the selection, the selected clip or the clip at the playhead" className={TOOL}>
          <Gauge size={14} aria-hidden /> Speed
        </button>
        {open && <Panel editor={editor} onClose={() => setOpen(false)} />}
      </div>
      <button type="button" data-testid="edit-freeze" onClick={() => { freezeAtPlayhead(editor); setOpen(true); }} title={`Hold the picture at the playhead (${spoken(3)}, no sound)`} className={TOOL}>
        <Pause size={14} aria-hidden /> Freeze
      </button>
    </>
  );
}
