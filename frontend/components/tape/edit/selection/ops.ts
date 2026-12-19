import { copyItems, deleteItems, duplicateItems, liftItems, moveItems, pasteItems, type Copied, type GroupCtx, type GroupResult } from '@/lib/edit/groupOps';
import { liftRange } from '@/lib/edit/clipCopy';
import { spoken } from '@/lib/edit/doc';
import { placedMarkers } from '@/lib/edit/markers';
import { itemsOf, pickedOf, rangePick, timedItems, toggleItem, type Item } from '@/lib/edit/selection';
import type { Editor, Selection } from '../editor';

/**
 * Picking several items and what the group does, for the timeline, the
 * keyboard and the selection chip. Each group action is one undo step
 * (lib/edit/groupOps.ts says what each does to clips, layers, sounds and
 * markers).
 */

/** The item Shift-click measures from: the last one picked on its own or added with Cmd/Ctrl. */
let anchor: Item | null = null;
/** What Copy put aside, with its spacing (shared by every edit in this tab, like a system clipboard). */
let copied: Copied[] = [];
/** The edit copied clips came from: they name moments of its takes, so they paste only there. */
let copiedFrom = '';

const ctxOf = (editor: Editor): GroupCtx => ({ duration: editor.source.duration, studio: editor.marks.studio });
export const selectedItems = (editor: Editor): Item[] => itemsOf(editor.selection);
export const isPicked = (selection: Selection, kind: Item['kind'], id: string) => itemsOf(selection).some((x) => x.kind === kind && x.id === id);
export const isMany = (selection: Selection) => selection?.kind === 'many';

/** Modifier keys of a click, as the timeline reads them. */
export interface Mods { shiftKey: boolean; metaKey: boolean; ctrlKey: boolean }
export const wantsMulti = (e: Mods) => e.shiftKey || e.metaKey || e.ctrlKey;

/**
 * A click on an item: with Cmd/Ctrl it is added or taken away, with Shift everything of its kind
 * from the anchor to it is added, else it is picked on its own (and becomes the anchor). Returns
 * true when the selection was handled as a multi-pick (the caller then skips its own single pick).
 */
export function pickWith(editor: Editor, item: Item, e: Mods): boolean {
  if (e.metaKey || e.ctrlKey) {
    editor.select(toggleItem(editor.selection, item) as Selection);
    anchor = item;
    return true;
  }
  if (e.shiftKey) {
    const all = timedItems(editor.store.doc, placedMarkers(editor.store.doc, editor.marks.studio));
    const from = anchor && itemsOf(editor.selection).some((x) => x.kind === anchor?.kind && x.id === anchor.id) ? anchor : itemsOf(editor.selection)[0] ?? null;
    editor.select(rangePick(all, from, item, editor.selection) as Selection);
    return true;
  }
  anchor = item;
  return false;
}

/** Sets the anchor without changing the selection (a plain click picked the item). */
export const setAnchor = (item: Item | null) => { anchor = item; };

/** Replaces the selection with these items (a marquee, Select all). */
export function pickItems(editor: Editor, items: Item[], add = false): void {
  editor.select(pickedOf(add ? [...selectedItems(editor), ...items] : items) as Selection);
  anchor = items[0] ?? anchor;
}

function apply(editor: Editor, r: GroupResult, keep: boolean): boolean {
  if (!r.ok) { editor.store.say(r.message); return false; }
  editor.store.commit(r.doc, r.label);
  editor.select(keep ? (pickedOf(r.items) as Selection) : null);
  return true;
}

export function deleteGroup(editor: Editor): boolean {
  const items = selectedItems(editor);
  if (!items.length) return false;
  return apply(editor, deleteItems(editor.store.doc, ctxOf(editor), items), false);
}

/** Moves the picked layers, sounds and markers by `delta` EDITED seconds (one undo step). */
export function nudgeGroup(editor: Editor, delta: number): boolean {
  return apply(editor, moveItems(editor.store.doc, ctxOf(editor), selectedItems(editor), delta), true);
}

/** The document a group drag shows, `delta` seconds from where the drag began (not an undo step yet). */
export function groupDragged(editor: Editor, items: Item[], delta: number) {
  const r = moveItems(editor.store.base(), ctxOf(editor), items, delta);
  return r.ok ? r.doc : null;
}

export function copyGroup(editor: Editor): boolean {
  const items = selectedItems(editor);
  const list = copyItems(editor.store.doc, ctxOf(editor), items);
  if (!list.length) { editor.store.say('Select something to copy.'); return items.length > 0; }
  copied = list;
  copiedFrom = editor.editId;
  const clips = list.filter((c) => c.kind === 'clip').length;
  editor.store.say(clips ? `Copied ${clips === 1 ? 'one clip' : `${clips} clips`}. Paste puts ${clips === 1 ? 'it' : 'them'} at the playhead.` : `Copied ${list.length === 1 ? 'one item' : `${list.length} items`}`);
  return true;
}

export const hasCopied = () => copied.length > 0;

export function pasteGroup(editor: Editor): boolean {
  if (!copied.length) return false;
  if (copiedFrom !== editor.editId && copied.some((c) => c.kind === 'clip')) { editor.store.say('Clips paste into the edit they were copied from. Add the take from Media instead.'); return true; }
  return apply(editor, pasteItems(editor.store.doc, ctxOf(editor), copied, editor.player.time), true);
}

/** Lift: the picked clips leave gaps (picked afterwards, so Delete closes them); anything else picked is deleted. */
export function liftGroup(editor: Editor): boolean {
  const items = selectedItems(editor);
  if (!items.length) return false;
  return apply(editor, liftItems(editor.store.doc, ctxOf(editor), items), true);
}

/** Lift a stretch of EDITED time: its clips go and a gap as long stays. */
export function liftStretch(editor: Editor, from: number, to: number): boolean {
  const r = liftRange(editor.store.doc, from, to);
  if (!r.ok) { editor.store.say(r.message); return false; }
  editor.store.commit(r.doc, `Lifted ${spoken(Math.abs(to - from))}`);
  editor.select(r.ids[0] ? { kind: 'clip', id: r.ids[0] } : null);
  return true;
}

export function duplicateGroup(editor: Editor): boolean {
  const items = selectedItems(editor);
  if (!items.length) return false;
  return apply(editor, duplicateItems(editor.store.doc, ctxOf(editor), items), true);
}

/** Every clip, layer, sound and marker on the timeline. */
export function selectAll(editor: Editor): void {
  const all = timedItems(editor.store.doc, placedMarkers(editor.store.doc, editor.marks.studio));
  pickItems(editor, all.map((x) => ({ kind: x.kind, id: x.id })));
  editor.store.say(`${all.length} items selected`);
}
