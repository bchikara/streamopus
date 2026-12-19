'use client';

import { useRef, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { MicOff } from 'lucide-react';
import { FRAME_SEC, type EditClip } from '@/lib/edit/doc';
import { setClipFade } from '@/lib/edit/clipAudio';
import { fittedFades } from '@/lib/edit/clipGain';
import type { Editor } from '../editor';
import { volumeText } from '../sound/ClipSoundCard';
import { SOUND_PANEL } from '../sound/ops';
import { GRIP_H } from './geometry';
import { clipLength } from '@/lib/edit/doc';
import { addClipKey, clipKeyable, clipKeyViews, clipLine, moveClipKey, removeClipKey } from '@/lib/edit/volumeKeys';
import { LevelLine, type LevelOps } from './LevelLine';

/**
 * A clip's own sound on its block: the fade ramps over the people's rows, a square handle at each top
 * corner under the grip to drag a fade (Premiere's and Final Cut's audio fade handles; CapCut does
 * the same on audio clips), the volume when it is not 100%, and a note when the sound is detached.
 * Handles are `data-role="button"` so the timeline's own gestures leave them alone, and sit a few
 * pixels in from the edges so they are not grabbed for a trim by mistake (the complaint Premiere
 * users make about its fade squares).
 */

const FOCUS_IN = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-black';
const HANDLE = `absolute z-[4] h-[9px] w-[9px] -translate-x-1/2 cursor-ew-resize touch-none rounded-[2px] border-[1.5px] border-black bg-white ${FOCUS_IN}`;
const INSET = 12;

interface Drag { which: 'in' | 'out'; x0: number; fade0: number; pps: number; moved: boolean }

/** The clip's volume line and points (lib/edit/volumeKeys.ts). */
const clipOps = (clip: EditClip): LevelOps => ({
  line: (offset) => clipLine(clip, offset), points: clipKeyViews(clip),
  add: (doc, offset) => addClipKey(doc, clip.id, offset), move: (doc, i, offset, level) => moveClipKey(doc, clip.id, i, offset, level), remove: (doc, i) => removeClipKey(doc, clip.id, i),
});

export function ClipFades({ editor, clip, n, width, height }: { editor: Editor; clip: EditClip; n: number; /** px of the block */ width: number; height: number }) {
  const { store } = editor;
  const drag = useRef<Drag | null>(null);
  const length = clip.end - clip.start;
  const pps = width / Math.max(0.001, length);
  const fades = fittedFades(clip.audio, length);
  const detached = clip.audio?.detached === true;
  const volume = clip.audio?.volume ?? 1;
  const body = height - GRIP_H;
  const fi = fades.fadeIn * pps;
  const fo = fades.fadeOut * pps;

  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.x0) / d.pps;
    const next = setClipFade(store.base(), clip.id, d.which, d.fade0 + (d.which === 'in' ? dx : -dx));
    d.moved = true;
    if (next) store.preview(next);
  };
  const end = () => {
    const d = drag.current;
    drag.current = null;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    if (d?.moved) store.settle(`Fade ${d.which} of clip ${n}`);
  };
  const start = (e: ReactPointerEvent, which: 'in' | 'out') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    editor.select({ kind: 'clip', id: clip.id });
    editor.show(SOUND_PANEL);
    drag.current = { which, x0: e.clientX, fade0: which === 'in' ? fades.fadeIn : fades.fadeOut, pps, moved: false };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };
  const keys = (e: KeyboardEvent, which: 'in' | 'out') => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    e.stopPropagation();
    const step = (e.shiftKey ? 1 : FRAME_SEC) * (e.key === 'ArrowRight' ? 1 : -1) * (which === 'in' ? 1 : -1);
    const next = setClipFade(store.doc, clip.id, which, (which === 'in' ? fades.fadeIn : fades.fadeOut) + step);
    if (next) store.commit(next, `Fade ${which} of clip ${n}`);
  };
  const handle = (which: 'in' | 'out') => {
    const sec = which === 'in' ? fades.fadeIn : fades.fadeOut;
    const left = which === 'in' ? Math.min(width / 2, INSET + fi) : Math.max(width / 2, width - INSET - fo);
    return (
      <span data-role="button" data-clip-fade={which} role="slider" tabIndex={0} aria-label={`Fade ${which} of clip ${n}`} aria-valuemin={0} aria-valuemax={Math.round(length * 100) / 100} aria-valuenow={Math.round(sec * 100) / 100} aria-valuetext={`${sec.toFixed(1)} s`}
        title={`Fade ${which}: ${sec.toFixed(1)} s (drag)`} onPointerDown={(e) => start(e, which)} onKeyDown={(e) => keys(e, which)}
        className={HANDLE} style={{ left, top: GRIP_H + 2 }} />
    );
  };
  return (
    <>
      {(fi >= 1 || fo >= 1) && !detached && (
        <svg aria-hidden width={width} height={body} className="pointer-events-none absolute left-0 z-[2]" style={{ top: GRIP_H }}>
          {fi >= 1 && <polygon points={`0,0 ${fi},0 0,${body}`} fill="#000" fillOpacity={0.12} />}
          {fo >= 1 && <polygon points={`${width},0 ${width - fo},0 ${width},${body}`} fill="#000" fillOpacity={0.12} />}
          {fi >= 1 && <line x1={0} y1={body} x2={fi} y2={0} stroke="#000" strokeWidth={1} />}
          {fo >= 1 && <line x1={width - fo} y1={0} x2={width} y2={body} stroke="#000" strokeWidth={1} />}
        </svg>
      )}
      {detached && width > 40 && (
        <span data-testid="edit-clip-silent" title="Its sound is detached: the picture plays silent" className="pointer-events-none absolute right-1 z-[2] flex items-center gap-1 rounded-full bg-white/90 px-1.5 py-[1px] text-[10px] font-medium text-[#4A4E55]" style={{ bottom: 3 }}>
          <MicOff size={10} aria-hidden />{width > 110 && 'Sound detached'}
        </span>
      )}
      {!detached && volume !== 1 && width > 60 && (
        <span data-testid="edit-clip-level" className="pointer-events-none absolute right-1 z-[2] rounded-full bg-white/90 px-1.5 py-[1px] text-[10px] font-medium tabular-nums text-[#4A4E55]" style={{ bottom: 3 }}>{volumeText(volume)}</span>
      )}
      {!detached && clipKeyable(clip) && <LevelLine editor={editor} ops={clipOps(clip)} name={`clip ${n}`} length={clipLength(clip)} width={width} height={body} top={GRIP_H}
        shown={(editor.selection?.kind === 'clip' && editor.selection.id === clip.id) || volume !== 1} />}
      {!detached && width > 48 && handle('in')}
      {!detached && width > 48 && handle('out')}
    </>
  );
}
