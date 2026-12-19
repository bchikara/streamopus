'use client';

import { useEffect, useState } from 'react';
import { sourceEndAt } from '@/lib/edit/anchor';
import { axisEnd, editedToSource, totalLength, type EditOverlay } from '@/lib/edit/doc';
import { DEFAULT_OVERLAY_SEC, isWholeEdit, moveOverlay, overlayPieces, setOverlaySpan, trimOverlay } from '@/lib/edit/overlays';
import { timecode } from '@/lib/edit/timeline';
import { assetUrl } from '@/lib/stage/assets';
import { FIELD, LABEL } from '@/components/tape/setups/scenes/SourceFields';
import { CHECKBOX, FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';

/**
 * When an overlay is on screen, in the edit's own time (what the timeline
 * shows): start, end, or the whole edit (how a logo or watermark is kept on
 * throughout in Riverside, Zencastr and Descript). The times are stored
 * against the take, so the overlay stays on its content through cuts; when
 * its whole part of the take was cut it says so and offers a way back.
 */

const SMALL = `rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] ${FOCUS}`;

/** A seconds field that keeps what is typed until it is left or Enter is pressed. */
function Seconds({ label, value, onSet }: { label: string; value: number; onSet: (v: number) => void }) {
  const shown = (Math.round(value * 100) / 100).toString();
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const done = () => { const v = Number(text); if (text !== '' && Number.isFinite(v) && Math.abs(v - value) > 0.004) onSet(v); else setText(shown); };
  return (
    <label className={LABEL}>{label}
      <input type="number" step={0.1} min={0} value={text} onChange={(e) => setText(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') done(); }} className={`${FIELD} mt-0.5`} />
    </label>
  );
}

/** The length of a video file, seconds; null when it cannot be read. */
function mediaLength(src: string): Promise<number | null> {
  return new Promise((resolve) => {
    const el = document.createElement('video');
    const finish = (v: number | null) => { el.removeAttribute('src'); el.load(); resolve(v); };
    el.preload = 'metadata';
    el.onloadedmetadata = () => finish(Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null);
    el.onerror = () => finish(null);
    window.setTimeout(() => finish(null), 15_000);
    el.src = assetUrl(src);
  });
}

/** A video that still has the starting length gets its own length once its file is known. `always`: asked for by the person. */
export function fitToMedia(editor: Editor, id: string, src: string, always = false): void {
  void mediaLength(src).then((length) => {
    const { store } = editor;
    const doc = store.current();
    const o = doc.overlays.find((x) => x.id === id);
    const first = o ? overlayPieces(doc, o)[0] : undefined;
    if (!o || !first || o.layer.props.src !== src) return;
    if (length === null) { if (always) store.say('Could not read that video’s length.'); return; }
    const seen = overlayPieces(doc, o).reduce((sum, p) => sum + (p.to - p.from), 0);
    if (!always && Math.abs(seen - DEFAULT_OVERLAY_SEC) > 0.05) return;
    const next = trimOverlay(doc, id, 'end', Math.min(totalLength(doc), first.from + length));
    if (next) store.commit(next, `Fitted ${o.layer.name} to its length`); else if (always) store.say('It already runs for its whole length.');
  });
}

export function Timing({ editor, overlay }: { editor: Editor; overlay: EditOverlay }) {
  const { store, source, player } = editor;
  const doc = store.doc;
  const parts = overlayPieces(doc, overlay);
  // The whole edit spans every source (each on its own slot of the source axis).
  const end = axisEnd(doc, source.duration);
  const whole = isWholeEdit(overlay, end);
  const name = overlay.layer.name;
  const toPlayhead = () => {
    const t = Math.min(player.time, Math.max(0, totalLength(doc) - 0.1));
    const next = whole || parts.length === 0
      ? setOverlaySpan(doc, overlay.id, editedToSource(doc, t), sourceEndAt(doc, Math.min(totalLength(doc), t + DEFAULT_OVERLAY_SEC)), end)
      : moveOverlay(doc, overlay.id, t, source.duration);
    if (next) store.commit(next, `Moved ${name} to the playhead`);
  };
  const wholeBox = (
    <label className="flex items-center gap-2 text-[13px]">
      <input type="checkbox" className={CHECKBOX} checked={whole} onChange={(e) => { if (e.target.checked) { const next = setOverlaySpan(doc, overlay.id, 0, end, end); if (next) store.commit(next, `Showed ${name} for the whole edit`); } else toPlayhead(); }} />
      Show for the whole edit
    </label>
  );
  if (parts.length === 0) {
    return (
      <>
        <p role="status" data-testid="edit-overlay-hidden" className="rounded-[8px] bg-[#F1F2F4] p-2 text-[12px] leading-snug text-[#2B2E33]">Not on screen: the part of the take it sits on was cut. Bring the cut back and it returns, or move it.</p>
        <button type="button" onClick={toPlayhead} className={SMALL}>Move it to the playhead</button>
      </>
    );
  }
  const from = parts[0].from;
  const to = parts[parts.length - 1].to;
  const trim = (edge: 'start' | 'end', v: number) => {
    const next = trimOverlay(doc, overlay.id, edge, Math.min(totalLength(doc), Math.max(0, v)));
    if (next) store.commit(next, `Changed when ${name} ${edge === 'start' ? 'starts' : 'ends'}`);
  };
  return (
    <>
      {wholeBox}
      {!whole && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <Seconds label="Starts at (s)" value={from} onSet={(v) => trim('start', v)} />
            <Seconds label="Ends at (s)" value={to} onSet={(v) => trim('end', v)} />
          </div>
          <p data-testid="edit-overlay-times" className="text-[12px] tabular-nums text-[#6B6F76]">{timecode(from, true)} to {timecode(to, true)}{parts.length > 1 ? `, in ${parts.length} parts` : ''}. It stays on this part of the take when you cut earlier.</p>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={toPlayhead} className={SMALL}>Start at the playhead</button>
            {overlay.layer.type === 'video' && overlay.layer.props.src && <button type="button" onClick={() => fitToMedia(editor, overlay.id, String(overlay.layer.props.src), true)} className={SMALL}>Fit to the video’s length</button>}
          </div>
        </>
      )}
    </>
  );
}
