'use client';

import { EyeOff, Plus } from 'lucide-react';
import { kindOf } from '@/components/tape/setups/scenes/sources';
import { axisEnd } from '@/lib/edit/doc';
import { isWholeEdit, overlayPieces } from '@/lib/edit/overlays';
import { timecode } from '@/lib/edit/timeline';
import { BTN_PRIMARY_SM, FOCUS, LIST_CARD } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { useEditorKit } from './kit';
import { OverlayInspector } from './OverlayInspector';
import { pickOverlay } from './ops';

/**
 * Everything added on top of the edit, front first (a layers list, as in
 * Figma and the scene editor's Sources list), with the settings of the one
 * that is picked under it. An overlay whose part of the take was cut stays
 * in the list, marked, so it is never lost without a trace.
 */
export function AddedPanel({ editor }: { editor: Editor }) {
  const { store, source, selection, addSource } = editor;
  const kit = useEditorKit();
  const doc = store.doc;
  const picked = selection?.kind === 'overlay' ? doc.overlays.find((o) => o.id === selection.id) : undefined;
  return (
    <div className="flex min-h-full flex-col">
      <div className="space-y-3 p-3">
        <button type="button" onClick={addSource} className={`${BTN_PRIMARY_SM} w-full`}><Plus size={15} aria-hidden /> Add a source</button>
        {doc.overlays.length === 0 ? (
          <p className="px-1 text-[13px] leading-snug text-[#4A4E55]">Nothing added yet. Add a title, a logo, a video, a lower third or a widget. It starts at the playhead and stays on that part of the take when you cut.</p>
        ) : (
          <ul aria-label="Added to this edit" className={`${LIST_CARD} overflow-hidden !rounded-[16px]`}>
            {[...doc.overlays].reverse().map((o) => {
              const kind = kindOf(o.layer);
              const parts = overlayPieces(doc, o);
              const on = picked?.id === o.id;
              const when = parts.length === 0 ? 'Cut' : isWholeEdit(o, axisEnd(store.doc, source.duration)) ? 'Whole edit' : `${timecode(parts[0].from)} to ${timecode(parts[parts.length - 1].to)}`;
              return (
                <li key={o.id}>
                  <button type="button" data-testid="edit-added" aria-pressed={on} onClick={() => pickOverlay(editor, o.id, true)} className={`flex w-full items-center gap-2 px-3 py-2 text-left text-[13px] ${on ? 'bg-[#EAF9A6]' : 'hover:bg-[#F6F7F8]'} ${FOCUS}`}>
                    <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-[7px] ${on ? 'bg-[#C7F000]' : 'bg-[#F1F2F4]'}`}><kind.Icon size={13} aria-hidden /></span>
                    <span className="min-w-0 flex-1 truncate font-medium">{o.layer.name}</span>
                    {parts.length === 0 && <EyeOff size={13} aria-hidden className="shrink-0 text-[#6B6F76]" />}
                    <span className="shrink-0 tabular-nums text-[12px] text-[#6B6F76]">{when}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {picked && <OverlayInspector key={picked.id} editor={editor} overlay={picked} kit={kit} />}
    </div>
  );
}
