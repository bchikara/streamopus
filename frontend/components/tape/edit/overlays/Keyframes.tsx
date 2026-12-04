'use client';

import { Diamond, Trash2 } from 'lucide-react';
import type { EditOverlay } from '@/lib/edit/doc';
import { EASE_LABEL, EASES, KEY_SNAP_SEC, type Ease } from '@/lib/edit/keyframes';
import { addKey, clearKeys, keyEdited, removeKey, setKeyEase } from '@/lib/edit/overlayKeys';
import { overlayClock } from '@/lib/edit/overlays';
import { timecode } from '@/lib/edit/timeline';
import { FOCUS, LIST_CARD } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { useEditedTime } from '../usePlayer';
import { seenFor } from './OverlayStage';

/**
 * Keyframes of one added source (CapCut's model; lib/edit/overlayKeys.ts): one button records where it is
 * at the playhead; after that, moving, resizing, rotating or fading it on the canvas or in Layout changes
 * the keyframe at the playhead (or adds one there). Each keyframe lists its time (click to go there), the
 * easing of the stretch that leaves it, and a delete. Its diamonds sit on its block in the timeline and
 * drag to move (timeline/KeyDiamonds.tsx). Entry and exit animations play on top of the keyframed place.
 */

const SMALL = `inline-flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`;

export function Keyframes({ editor, overlay }: { editor: Editor; overlay: EditOverlay }) {
  const { store, player } = editor;
  const t = useEditedTime(player, 15);
  const doc = store.doc;
  const clock = overlayClock(doc, overlay, t);
  const keys = overlay.keys ?? [];
  const onKey = clock !== null && keys.some((k) => Math.abs(k.t - clock) < KEY_SNAP_SEC);
  const commit = (next: ReturnType<typeof addKey>, label: string) => { if (next) store.commit(next, label); };
  // The key goes where the playhead is now: the rendered time lags a seek by up to a frame of the throttle,
  // and a click in that gap put the keyframe at the previous playhead (the same live read as OverlayHandles).
  const addHere = () => {
    const live = player.time;
    const at = overlayClock(store.current(), overlay, live);
    if (at !== null) commit(addKey(store.current(), overlay.id, at), `Keyframe at ${timecode(live, true)}`);
  };
  const seen = seenFor(doc, overlay);
  return (
    <div className="space-y-2" data-testid="edit-keyframes">
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" data-testid="key-add" disabled={clock === null || onKey} onClick={addHere} className={SMALL}>
          <Diamond size={12} aria-hidden /> {onKey ? 'Keyframe here' : 'Add keyframe'}
        </button>
        {keys.length > 0 && <button type="button" onClick={() => commit(clearKeys(doc, overlay.id), 'Removed all keyframes')} className={SMALL}>Remove all</button>}
      </div>
      <p className="text-[12px] leading-snug text-[#4A4E55]">
        {clock === null ? 'Move the playhead over this source to add a keyframe.'
          : keys.length === 0 ? 'Adds where it is now. Then move the playhead, and move, resize, turn or fade it: a keyframe is added there.'
            : 'Changes to its place, size, rotation or opacity go to the keyframe at the playhead.'}
      </p>
      {keys.length > 0 && (
        <ul aria-label="Keyframes" className={`${LIST_CARD} !rounded-[14px]`}>
          {keys.map((k, i) => {
            const at = keyEdited(doc, overlay, k.t);
            const last = i === keys.length - 1;
            return (
              <li key={`${k.t}-${i}`} data-testid="key-row" className="flex items-center gap-2 px-2.5 py-1.5 text-[12px]">
                <button type="button" disabled={at === null} onClick={() => at !== null && player.seek(at)} title="Go to this keyframe" className={`flex items-center gap-1 rounded-[6px] px-1 tabular-nums hover:bg-[#F1F2F4] ${FOCUS}`}>
                  <Diamond size={11} aria-hidden className={clock !== null && Math.abs(k.t - clock) < KEY_SNAP_SEC ? 'fill-[#C7F000]' : ''} /> {at === null ? 'Cut' : timecode(at, true)}
                </button>
                {!last ? (
                  <select value={k.ease ?? 'linear'} aria-label={`Easing after the keyframe at ${timecode(at ?? 0, true)}`} onChange={(e) => commit(setKeyEase(doc, overlay.id, k.t, e.target.value as Ease), 'Keyframe easing')}
                    className={`min-w-0 flex-1 rounded-[8px] border border-[#C9CDD2] bg-white px-1.5 py-0.5 text-[12px] ${FOCUS}`}>
                    {EASES.map((e) => <option key={e} value={e}>{EASE_LABEL[e]}</option>)}
                  </select>
                ) : <span className="flex-1 text-[#6B6F76]">{k.t >= seen - 0.01 ? 'At the end' : 'Holds from here'}</span>}
                <button type="button" onClick={() => commit(removeKey(doc, overlay.id, k.t), 'Removed a keyframe')} aria-label={`Delete the keyframe at ${timecode(at ?? 0, true)}`} className={`grid h-6 w-6 place-items-center rounded-full hover:bg-[#F1F2F4] ${FOCUS}`}><Trash2 size={12} aria-hidden /></button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
