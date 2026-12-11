'use client';

import { Plus, Scissors, SquareDashed, Trash2, Volume2, ZoomIn, ZoomOut } from 'lucide-react';
import { clipLength, isGap, spans, spoken } from '@/lib/edit/doc';
import { isFreeze, isReversed, speedLabel, speedOf } from '@/lib/edit/clipTime';
import { MAX_PX_PER_SEC, timecode } from '@/lib/edit/timeline';
import { FOCUS, KBD } from '@/components/tape/ui';
import { deleteAngle } from '../multicam/ops';
import type { Editor } from '../editor';
import { deleteOverlay, deleteSection } from '../overlays/ops';
import { deleteSound, SOUND_PANEL, splitSoundAtPlayhead } from '../sound/ops';
import { liftGroup, liftStretch } from '../selection/ops';
import type { TimelineView } from './useTimelineView';
import { VoiceoverButton } from '../voiceover/VoiceoverButton';
import { SpeedTools } from '../speed/SpeedMenu';
import { ImageTools } from '../images/ImageTools';
import { SplitAtShots } from './ShotTicks';

/** The timeline's tools: split, delete, what is selected, and zoom. Every key shown is the person's own (editor.keys.hint). */

/** "Split at the playhead (⌘K)", or the words alone when the action has no key. */
export const withKey = (words: string, key: string): string => (key ? `${words} (${key})` : words);

const TOOL = `inline-flex h-8 items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 text-[13px] font-medium hover:bg-[#F6F7F8] disabled:border-[#C9CDD2] disabled:text-[#9AA0A8] disabled:hover:bg-white ${FOCUS}`;
const ICON = `grid h-8 w-8 place-items-center rounded-[10px] text-[#2B2E33] hover:bg-[#F1F2F4] disabled:opacity-30 ${FOCUS}`;

function describe(editor: Editor): string {
  const { selection, store } = editor;
  if (!selection) return '';
  if (selection.kind === 'overlay') { const o = store.doc.overlays.find((x) => x.id === selection.id); return o ? `${o.layer.name} selected` : ''; }
  if (selection.kind === 'layout') return 'Layout section selected';
  if (selection.kind === 'angle') return 'Camera switch selected';
  if (selection.kind === 'sound') { const s = store.doc.sounds.find((x) => x.id === selection.id); return s ? `${s.name} selected` : ''; }
  if (selection.kind === 'range') return `${timecode(selection.from, true)} to ${timecode(selection.to, true)} selected (${spoken(selection.to - selection.from)})`;
  if (selection.kind === 'many') return `${selection.items.length} items selected`;
  if (selection.kind === 'marker') return 'Marker selected';
  if (selection.kind === 'chapter') return 'Chapter selected';
  const all = spans(store.doc);
  const hit = all.find((s) => s.clip.id === selection.id);
  if (!hit) return '';
  if (isGap(hit.clip)) return `Gap of ${spoken(clipLength(hit.clip))} selected. Delete closes it up`;
  const how = editor.sources.at(hit.clip.start).source?.still ? ', picture' : isFreeze(hit.clip) ? ', freeze frame' : `${speedOf(hit.clip) !== 1 ? `, ${speedLabel(speedOf(hit.clip))}` : ''}${isReversed(hit.clip) ? ', reversed' : ''}${hit.clip.repeat ? ', plays again' : ''}`;
  return `Clip ${hit.index + 1} of ${all.length} selected (${spoken(clipLength(hit.clip))}${how})`;
}

export function Toolbar({ editor, view, shots = [] }: { editor: Editor; view: TimelineView; /** Shot changes in EDITED seconds (ShotTicks.tsx useShots). */ shots?: ReadonlyArray<number> }) {
  const { ops, selection } = editor;
  // The slider works on a log scale: each step feels the same from "whole take" to "single frames".
  const lo = Math.log(view.minPps);
  const hi = Math.log(MAX_PX_PER_SEC);
  const pos = hi > lo ? Math.round(((Math.log(view.pps) - lo) / (hi - lo)) * 100) : 0;
  return (
    <div role="toolbar" aria-label="Timeline tools" className="flex h-11 shrink-0 items-center gap-2 border-b border-[#E3E5E8] bg-white px-3">
      <button type="button" onClick={() => { if (selection?.kind !== 'sound' || !splitSoundAtPlayhead(editor, selection.id)) ops.split(); }} title={withKey('Split at the playhead', editor.keys.hint('edit.split'))} data-testid="edit-split" className={TOOL}><Scissors size={14} aria-hidden /> Split {editor.keys.hint('edit.split') && <kbd data-testid="edit-split-key" className={`${KBD} !px-1 !py-0 !text-[11px]`}>{editor.keys.hint('edit.split')}</kbd>}</button>
      <button type="button" onClick={() => { if (selection?.kind === 'overlay') deleteOverlay(editor, selection.id); else if (selection?.kind === 'layout') deleteSection(editor, selection.id); else if (selection?.kind === 'angle') deleteAngle(editor, selection.id); else if (selection?.kind === 'sound') deleteSound(editor, selection.id); else ops.remove(); }} disabled={!selection} title={selection ? withKey('Delete the selection', editor.keys.hint('edit.delete')) : 'Select a clip or drag across the timeline first'} className={TOOL}><Trash2 size={14} aria-hidden /> Delete</button>
      {(selection?.kind === 'clip' || selection?.kind === 'many' || selection?.kind === 'range') && (
        <button type="button" data-testid="edit-lift" onClick={() => (selection.kind === 'range' ? liftStretch(editor, selection.from, selection.to) : liftGroup(editor))}
          title={withKey('Delete leaving a gap; nothing after it moves', editor.keys.hint('edit.lift'))} className={TOOL}><SquareDashed size={14} aria-hidden /> Lift</button>
      )}
      {selection?.kind === 'clip' && <button type="button" data-testid="edit-clip-sound-open" onClick={() => editor.show(SOUND_PANEL)} title="Volume, fades and detach for this clip's sound" className={TOOL}><Volume2 size={14} aria-hidden /> Sound</button>}
      <SplitAtShots editor={editor} ticks={shots} className={TOOL} />
      <SpeedTools editor={editor} />
      <ImageTools editor={editor} />
      <button type="button" onClick={editor.addSource} title="Add a title, image, video or widget at the playhead" className={TOOL}><Plus size={14} aria-hidden /> Add</button>
      <VoiceoverButton editor={editor} />
      <p role="status" data-testid="edit-selection" className="min-w-0 truncate text-[13px] tabular-nums text-[#4A4E55]">{describe(editor)}</p>
      <div className="ml-auto flex items-center gap-1">
        <button type="button" onClick={() => view.zoomBy(1 / 1.5)} aria-label="Zoom out" title={withKey('Zoom out', editor.keys.hint('view.zoomOut'))} className={ICON}><ZoomOut size={16} aria-hidden /></button>
        <input type="range" min={0} max={100} step={1} value={pos} aria-label="Timeline zoom" aria-valuetext={`${Math.round(view.pps)} pixels a second`}
          onChange={(e) => view.zoomTo(Math.exp(lo + (Number(e.target.value) / 100) * (hi - lo)))} className={`h-1 w-28 accent-black ${FOCUS}`} />
        <button type="button" onClick={() => view.zoomBy(1.5)} aria-label="Zoom in" title={withKey('Zoom in', editor.keys.hint('view.zoomIn'))} className={ICON}><ZoomIn size={16} aria-hidden /></button>
        <button type="button" onClick={view.fit} aria-pressed={view.fitted} title={withKey('Show the whole edit', editor.keys.hint('view.fit'))} className={`${TOOL} aria-pressed:bg-black aria-pressed:text-white`}>Fit</button>
      </div>
    </div>
  );
}
