'use client';

import { Plus, X } from 'lucide-react';
import { spans, type EditClip, type EditSound } from '@/lib/edit/doc';
import { addClipKey, addSoundKey, clearClipKeys, clearSoundKeys, clipKeyable } from '@/lib/edit/volumeKeys';
import { FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { change } from './ops';
import { useEditedTime } from '../usePlayer';

/**
 * Volume points from the inspector, for those who do not Alt-click the timeline line: how many the
 * item has, Add at the playhead (on the line as it is, then dragged or nudged with the arrow keys on
 * the timeline), Remove all (the volume stays). iMovie hides its keyframes behind a modifier click
 * only; Premiere's clip panel has an add-keyframe button next to the volume, which this follows.
 */

const SMALL = `inline-flex items-center gap-1 rounded-full border-[1.5px] border-black bg-white px-2.5 py-1 text-[12px] font-medium hover:bg-[#F6F7F8] disabled:opacity-40 ${FOCUS}`;

function Row({ count, canAdd, onAdd, onClear, hint }: { count: number; canAdd: boolean; onAdd: () => void; onClear: () => void; hint: string }) {
  return (
    <div data-testid="edit-volume-points" className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-auto text-[12px] font-medium text-[#4A4E55]">{count === 0 ? 'No volume points' : `${count} volume point${count === 1 ? '' : 's'}`}</span>
        <button type="button" data-testid="edit-volume-point-add" disabled={!canAdd} onClick={onAdd} title={canAdd ? 'Add a point on the volume line at the playhead' : hint} className={SMALL}><Plus size={12} aria-hidden /> At playhead</button>
        {count > 0 && <button type="button" data-testid="edit-volume-points-clear" onClick={onClear} className={SMALL}><X size={12} aria-hidden /> Remove all</button>}
      </div>
      <p className="text-[11px] leading-snug text-[#6B6F76]">Alt-click (Option-click) the line on the timeline to add one; drag it; double-click to remove.</p>
    </div>
  );
}

export function ClipVolumePoints({ editor, clip, n }: { editor: Editor; clip: EditClip; n: number }) {
  const { store, player } = editor;
  const now = useEditedTime(player, 4);
  const span = spans(store.doc).find((s) => s.clip.id === clip.id);
  const offset = span ? now - span.from : -1;
  const inside = span !== undefined && offset >= 0 && offset <= span.to - span.from;
  const keyable = clipKeyable(clip);
  return (
    <Row count={clip.audio?.keys?.length ?? 0} canAdd={keyable && inside} hint={keyable ? 'Put the playhead inside this clip first' : 'This clip is silent, so it has no volume line'}
      onAdd={() => change(editor, addClipKey(store.doc, clip.id, offset)?.doc ?? null, `Added a volume point to clip ${n}`)}
      onClear={() => change(editor, clearClipKeys(store.doc, clip.id), `Removed the volume points of clip ${n}`)} />
  );
}

export function SoundVolumePoints({ editor, sound, length }: { editor: Editor; sound: EditSound; length: number }) {
  const { store, player } = editor;
  const offset = useEditedTime(player, 4) - sound.at;
  const inside = offset >= 0 && offset <= length && sound.volume > 0;
  return (
    <Row count={sound.keys?.length ?? 0} canAdd={inside} hint={sound.volume > 0 ? 'Put the playhead inside this sound first' : 'Unmute it first'}
      onAdd={() => change(editor, addSoundKey(store.doc, sound.id, offset)?.doc ?? null, `Added a volume point to ${sound.name}`)}
      onClear={() => change(editor, clearSoundKeys(store.doc, sound.id), `Removed the volume points of ${sound.name}`)} />
  );
}
