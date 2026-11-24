'use client';

import { Copy, CopyPlus, Trash2, X } from 'lucide-react';
import { groupName } from '@/lib/edit/groupOps';
import { FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { copyGroup, deleteGroup, duplicateGroup, selectedItems } from './ops';

/**
 * While several items are picked: how many, and what the group can do, in a
 * small bar over the timeline's top edge. Figma's selection count and
 * Linear's bulk-action bar: it appears only for a multi-selection, never
 * blocks the timeline, and every button names its key. The picked items
 * themselves carry the outline, as in Final Cut and Premiere.
 */

const BTN = `inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium hover:bg-[#F1F2F4] ${FOCUS}`;

export function SelectionChip({ editor }: { editor: Editor }) {
  if (editor.selection?.kind !== 'many') return null;
  const items = selectedItems(editor);
  const k = editor.keys.hint;
  const movable = items.some((i) => i.kind !== 'clip');
  return (
    <div role="toolbar" aria-label={`${groupName(items)} selected`} data-testid="edit-selection-chip"
      className="absolute right-3 top-[50px] z-20 flex items-center gap-0.5 rounded-full border-[1.5px] border-black bg-white py-0.5 pl-3 pr-0.5 text-black shadow-[0_3px_0_0_#000]">
      <span className="mr-1 text-[12px] font-semibold tabular-nums" aria-live="polite">{groupName(items)} selected</span>
      {movable && <button type="button" onClick={() => copyGroup(editor)} title={`Copy (${k('edit.copy')})`} className={BTN}><Copy size={13} aria-hidden /> Copy</button>}
      {movable && <button type="button" onClick={() => duplicateGroup(editor)} title={`Duplicate (${k('edit.duplicate')})`} className={BTN}><CopyPlus size={13} aria-hidden /> Duplicate</button>}
      <button type="button" data-testid="edit-selection-delete" onClick={() => deleteGroup(editor)} title={`Delete (${k('edit.delete')}); clips close up`} className={BTN}><Trash2 size={13} aria-hidden /> Delete</button>
      <button type="button" onClick={() => editor.select(null)} aria-label="Clear the selection" title={`Clear (${k('select.none')})`} className={`grid h-7 w-7 place-items-center rounded-full hover:bg-[#F1F2F4] ${FOCUS}`}><X size={13} aria-hidden /></button>
    </div>
  );
}
