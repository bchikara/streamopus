'use client';

import { useEffect, useState } from 'react';
import { FRAME_SEC } from '@/lib/edit/doc';
import { MODE_NAMES } from '@/lib/edit/trimSession';
import { KBD } from '@/components/tape/ui';
import { useLiveTrim } from './session';

/**
 * A small mode hint over the timeline (Premiere and Final Cut put the tool's name by the pointer; DaVinci shows the
 * trim type in the timeline): which trim is happening, what it keeps, how far it has gone, and the keys that finish
 * it. Holding Alt shows what Alt does before anything is pressed, so slip and slide can be found without the docs.
 * Calm, one line, never blocking: it is information, not a dialog.
 */

function useAltHeld(): boolean {
  const [alt, setAlt] = useState(false);
  useEffect(() => {
    const on = (e: KeyboardEvent) => setAlt(e.altKey && !e.metaKey && !e.ctrlKey);
    const off = () => setAlt(false);
    window.addEventListener('keydown', on);
    window.addEventListener('keyup', on);
    window.addEventListener('blur', off);
    return () => { window.removeEventListener('keydown', on); window.removeEventListener('keyup', on); window.removeEventListener('blur', off); };
  }, []);
  return alt;
}

/** "+3 frames", "-1.2 s": how far a trim has gone. */
export function movedText(delta: number): string {
  const frames = Math.round(delta / FRAME_SEC);
  const sign = delta > 0 ? '+' : delta < 0 ? '-' : '';
  return Math.abs(frames) < 30 ? `${sign}${Math.abs(frames)} frame${Math.abs(frames) === 1 ? '' : 's'}` : `${sign}${Math.abs(delta).toFixed(2)} s`;
}

export function TrimHint() {
  const live = useLiveTrim();
  const alt = useAltHeld();
  const kind = live?.session.target.kind;
  if (!live && !alt) return null;
  const mode = kind ? MODE_NAMES[kind] : null;
  return (
    <div role="status" aria-live="polite" data-testid="trim-hint" data-mode={kind ?? 'alt'}
      className="pointer-events-none absolute right-3 top-[52px] z-[20] flex max-w-[calc(100%-24px)] items-center gap-2 truncate rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[12px] text-[#4A4E55] shadow-[0_2px_0_0_#000]">
      {mode ? (
        <>
          <span className="rounded-full bg-black px-2 py-[1px] text-[11px] font-semibold text-white">{mode.name}</span>
          <span className="truncate">{mode.keeps}</span>
          <span className="font-medium tabular-nums text-black">{movedText(live?.session.delta ?? 0)}</span>
          {live?.via === 'keys'
            ? <span className="hidden whitespace-nowrap md:inline"><kbd className={KBD}>←</kbd> <kbd className={KBD}>→</kbd> a frame, <kbd className={KBD}>Enter</kbd> keep, <kbd className={KBD}>Esc</kbd> cancel</span>
            : <span className="whitespace-nowrap"><kbd className={KBD}>Esc</kbd> cancels</span>}
        </>
      ) : (
        <span>Alt: drag a clip to <b className="text-black">slip</b> it, drag its top bar to <b className="text-black">slide</b> it</span>
      )}
    </div>
  );
}
