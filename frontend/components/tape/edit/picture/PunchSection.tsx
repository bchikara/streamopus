'use client';

import { Crosshair, Trash2, ZoomIn } from 'lucide-react';
import { editedToSource, sourceToEdited, totalLength } from '@/lib/edit/doc';
import { LIMITS, type EditZoom } from '@/lib/edit/picture';
import { addZoom, removeZoom, updateZoom } from '@/lib/edit/pictureOps';
import { timecode } from '@/lib/edit/timeline';
import { SEGMENT, SEGMENTED } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { ICON_BTN, Section, SliderRow, TOOL_BTN, percent, type PictureTarget } from './controls';
import { pictureUi, usePictureUi } from './pictureUi';

/**
 * Punch-ins: a zoom on a stretch of the edit, for emphasis or to hide a jump cut. A stretch of
 * the timeline, not a layout: Tella keeps a punch-in as a card on the timeline with an intro and
 * outro that are a smooth move or a cut, and Riverside's Zoom & pan is timed on the timeline with
 * easing; both sit on top of whatever layout is showing. Here it is stored against the take
 * (like layouts and added layers) so it stays with its words through later cuts, and is drawn on
 * the timeline's Zoom row (timeline/PunchRow.tsx).
 */

const DEFAULT = { scale: 1.3, ease: 0.4, sec: 3 };
const SMOOTH = 0.4;

/** The stretch to punch in on: the selected range, else three seconds from the playhead (SOURCE seconds). */
function stretchOf(editor: Editor): { start: number; end: number } | null {
  const doc = editor.store.doc;
  const total = totalLength(doc);
  const sel = editor.selection;
  const from = sel?.kind === 'range' ? sel.from : editor.player.time;
  const to = sel?.kind === 'range' ? sel.to : Math.min(total, from + DEFAULT.sec);
  const start = editedToSource(doc, from);
  const end = editedToSource(doc, Math.max(from, to - 0.001)) + 0.001;
  return end - start >= 0.1 ? { start, end } : null;
}

function PunchRow({ editor, target, z }: { editor: Editor; target: PictureTarget; z: EditZoom }) {
  const { store } = editor;
  const ui = usePictureUi();
  const at = sourceToEdited(store.doc, z.start);
  const end = sourceToEdited(store.doc, z.end);
  const focusing = ui.tool?.kind === 'punch' && ui.tool.zoomId === z.id;
  const focus = () => {
    if (focusing) { pictureUi.setTool(null); return; }
    if (at !== null) editor.player.seek(Math.min(at + 0.6, end ?? at));
    pictureUi.setTool({
      kind: 'punch', personId: target.personId, picture: target.kind, src: target.here, zoomId: z.id,
      onFocus: (fx, fy, done) => { store.preview(updateZoom(store.current(), z.id, { fx, fy })); if (done) store.settle('Moved a punch-in’s focus'); },
    });
  };
  return (
    <li data-testid="picture-punch" className="space-y-2 rounded-[14px] border border-[#E3E5E8] bg-white p-2.5">
      <div className="flex items-center gap-1.5 text-[12px]">
        <button type="button" className="min-w-0 flex-1 truncate text-left font-medium underline-offset-2 hover:underline" onClick={() => { if (at !== null) editor.player.seek(at); }}>
          {at === null ? 'In a part that is cut' : `${timecode(at)} – ${end === null ? '…' : timecode(end)}`}{z.person ? '' : ' · everyone'}
        </button>
        <button type="button" className={ICON_BTN} aria-pressed={focusing} aria-label="Drag the punch-in’s focus in the preview" title="Where to zoom: drag in the preview" onClick={focus}><Crosshair size={14} aria-hidden /></button>
        <button type="button" className={ICON_BTN} aria-label="Delete this punch-in" title="Delete" onClick={() => { pictureUi.setTool(null); store.commit(removeZoom(store.doc, z.id), 'Deleted a punch-in'); }}><Trash2 size={14} aria-hidden /></button>
      </div>
      <SliderRow label="Zoom" testId="picture-punch-scale" value={z.scale} min={LIMITS.punch[0]} max={LIMITS.punch[1]} step={0.05} show={percent}
        onChange={(v) => store.preview(updateZoom(store.current(), z.id, { scale: v }))} onDone={() => store.settle('Changed a punch-in')} onReset={() => store.commit(updateZoom(store.doc, z.id, { scale: DEFAULT.scale }), 'Reset a punch-in')} />
      <div role="radiogroup" aria-label="How it moves in and out" className={`${SEGMENTED} w-fit`}>
        {[{ label: 'Smooth', ease: SMOOTH }, { label: 'Cut', ease: 0 }].map((o) => (
          <button key={o.label} type="button" role="radio" aria-checked={(z.ease ?? 0) > 0 === o.ease > 0} className={`${SEGMENT} !px-3 !py-1 !text-[12px]`}
            onClick={() => store.commit(updateZoom(store.doc, z.id, { ease: o.ease || undefined }), `Punch-in: ${o.label.toLowerCase()}`)}>{o.label}</button>
        ))}
      </div>
    </li>
  );
}

export function PunchSection({ editor, target }: { editor: Editor; target: PictureTarget }) {
  const { store } = editor;
  const mine = (store.doc.zooms ?? []).filter((z) => !z.person || z.person === target.personId);
  const add = () => {
    const s = stretchOf(editor);
    if (!s) { store.say('Select a longer stretch, or move the playhead before the end.'); return; }
    const made = addZoom(store.doc, { ...s, scale: DEFAULT.scale, ease: DEFAULT.ease, person: target.personId, fx: target.picture.fx, fy: target.picture.fy });
    if (!made) { store.say('No more punch-ins fit in this edit.'); return; }
    store.commit(made.doc, `Punched in on ${target.name}`);
  };
  const ranged = editor.selection?.kind === 'range';
  return (
    <Section title="Punch-ins">
      <button type="button" className={TOOL_BTN} onClick={add} data-testid="picture-punch-add"><ZoomIn size={14} aria-hidden /> {ranged ? 'Punch in on the selection' : 'Punch in at the playhead'}</button>
      {mine.length === 0
        ? <p className="text-[12px] text-[#6B6F76]">Zoom in on {target.name} for a few seconds, for emphasis or to hide a jump cut. Select a stretch on the timeline first, or start at the playhead.</p>
        : <ul className="space-y-2">{mine.map((z) => <PunchRow key={z.id} editor={editor} target={target} z={z} />)}</ul>}
    </Section>
  );
}
