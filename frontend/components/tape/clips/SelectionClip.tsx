'use client';

import { useCallback, useEffect, useState, type RefObject } from 'react';
import { Check, Loader2, Scissors } from 'lucide-react';
import { clipSelection } from '@/lib/clips/direct';
import { clock, selectionRange, type DirectedMoment } from '@/lib/clips/directView';
import { BTN_SECONDARY, FOCUS } from '../ui';

/**
 * "Make a clip" from words selected in a transcript. References: Descript and
 * Riverside (select text, a small toolbar appears beside it with the actions
 * for that selection; Riverside's Magic Clips can clip a highlighted part).
 * A floating action, never a modal; once made, one line says so in place with
 * a way to open Moments. Words are found by their `data-w` index (the word
 * spans of TakeTranscriptText), so the clip runs from the first selected
 * word's start to the last one's end, on the take's own clock.
 */

interface Picked { from: number; to: number; x: number; y: number }

function pickedIn(box: HTMLElement): Picked | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!box.contains(range.commonAncestorContainer)) return null;
  let from = Infinity;
  let to = -Infinity;
  box.querySelectorAll<HTMLElement>('[data-w]').forEach((el) => {
    if (!range.intersectsNode(el)) return;
    const i = Number(el.dataset.w);
    if (Number.isFinite(i)) { from = Math.min(from, i); to = Math.max(to, i); }
  });
  if (!Number.isFinite(from)) return null;
  const r = range.getBoundingClientRect();
  return { from, to, x: r.left + r.width / 2, y: r.top };
}

/** The selected words of `box`, kept up to date while the person selects and scrolls. */
function useWordSelection(box: RefObject<HTMLElement | null>) {
  const [picked, setPicked] = useState<Picked | null>(null);
  const read = useCallback(() => { setPicked(box.current ? pickedIn(box.current) : null); }, [box]);
  useEffect(() => {
    document.addEventListener('selectionchange', read);
    window.addEventListener('scroll', read, true);
    return () => { document.removeEventListener('selectionchange', read); window.removeEventListener('scroll', read, true); };
  }, [read]);
  return picked;
}

export function SelectionClip({ box, words, recordingId, onMade, onOpen }: {
  box: RefObject<HTMLElement | null>; words: ReadonlyArray<{ start: number; end: number }>; recordingId: string;
  onMade?: (m: DirectedMoment) => void; onOpen?: () => void;
}) {
  const picked = useWordSelection(box);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<DirectedMoment | null>(null);
  const [problem, setProblem] = useState('');
  const make = async () => {
    if (!picked || busy) return;
    const edges = selectionRange(words.slice(picked.from, picked.to + 1));
    if (typeof edges === 'string') { setProblem(edges); return; }
    setBusy(true); setProblem(''); setDone(null);
    const r = await clipSelection(recordingId, edges.startSec, edges.endSec);
    setBusy(false);
    if (!r.ok) { setProblem(r.message); return; }
    setDone(r.value);
    onMade?.(r.value);
    window.getSelection()?.removeAllRanges();
  };
  return (
    <>
      {picked && (
        <div role="toolbar" aria-label="Selected words" style={{ left: picked.x, top: Math.max(8, picked.y - 52) }}
          className="fixed z-40 -translate-x-1/2 rounded-full border-2 border-black bg-white p-1 shadow-[0_4px_0_0_#000]">
          {/* Keep the selection: pressing the button must not clear it before the click. */}
          <button type="button" data-testid="clip-selection-make" disabled={busy} onMouseDown={(e) => e.preventDefault()} onClick={() => { void make(); }}
            className={`inline-flex items-center gap-1.5 rounded-full bg-[#C7F000] px-3 py-1.5 text-[14px] font-semibold text-black disabled:opacity-60 ${FOCUS}`}>
            {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Scissors size={14} aria-hidden />}Make a clip
          </button>
        </div>
      )}
      {(done || problem) && (
        <p role={problem ? 'alert' : 'status'} data-testid={done ? 'clip-selection-done' : 'clip-selection-problem'} className="mt-3 flex flex-wrap items-center gap-2 rounded-[14px] bg-[#F6F7F8] px-4 py-2.5 text-[14px]">
          {done ? <><Check size={16} aria-hidden /><span>Clip added to Moments ({clock(done.startSec)} to {clock(done.endSec)}).</span>{onOpen && <button type="button" onClick={onOpen} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}>Open Moments</button>}</>
            : <span className="text-[#C42A14]">{problem}</span>}
        </p>
      )}
    </>
  );
}
