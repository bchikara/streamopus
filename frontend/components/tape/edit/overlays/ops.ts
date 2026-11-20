import { widgetStart, type SourceKind } from '@/components/tape/setups/scenes/sources';
import { addOverlay, copyOverlay, DEFAULT_OVERLAY_SEC, overlayPieces, removeOverlay, reorderOverlay, type OrderMove } from '@/lib/edit/overlays';
import { removeSection } from '@/lib/edit/layouts';
import type { EditOverlay } from '@/lib/edit/doc';
import { timecode } from '@/lib/edit/timeline';
import { newLayer, type Layer } from '@/lib/stage/scene';
import type { Editor } from '../editor';

/**
 * Commands on what is added to an edit. Each is one named undo step, called
 * the same way from the dialog, the panel, the timeline, the canvas and the
 * keyboard.
 */

/** The side panel that holds what was added (its id in panels.ts). */
export const ADDED_PANEL = 'added';
export const LAYOUT_PANEL = 'layout';

/**
 * A layer as the editor keeps it. A video plays once with its sound on
 * (set in its settings); a countdown counts down over its own length and a
 * clock starts from the moment it was added: in an edit both run on the
 * edit's time, not the wall clock, so `until` holds a length or a start.
 */
function forEdit(layer: Layer, length: number): Layer {
  const props = { ...layer.props };
  if (layer.type === 'video') { props.loop = false; props.muted = false; }
  if (layer.type === 'widget' && props.kind === 'countdown') props.until = Math.round(length * 1000);
  if (layer.type === 'widget' && props.kind === 'clock') props.until = Date.now();
  return { ...layer, flipH: layer.flipH ?? false, flipV: layer.flipV ?? false, volume: layer.volume ?? 1, muted: layer.muted ?? false, filters: layer.filters ?? [], visible: true, locked: false, props };
}

function place(editor: Editor, layer: Layer): void {
  const { store, player, source, select, show } = editor;
  const made = addOverlay(store.doc, forEdit(layer, DEFAULT_OVERLAY_SEC), player.time, DEFAULT_OVERLAY_SEC, source.duration);
  store.commit(made.doc, `Added ${layer.name}`);
  store.say(`Added ${layer.name} at ${timecode(player.time)} for ${DEFAULT_OVERLAY_SEC} s`);
  select({ kind: 'overlay', id: made.id });
  show(ADDED_PANEL);
}

/** From the Add a source dialog: a new source of that kind at the playhead. */
export function addKind(editor: Editor, kind: SourceKind, name: string): void {
  const base = newLayer(kind.type);
  const start = kind.type === 'widget' ? widgetStart(String(kind.props?.kind)) : {};
  place(editor, { ...base, ...start, name, props: { ...base.props, ...(kind.props ?? {}), ...(start.props ?? {}) } });
}

/** From "add an existing one": a copy of a layer from one of the person's scenes. */
export function reuseLayer(editor: Editor, layer: Layer): void {
  place(editor, { ...layer, crop: { ...layer.crop }, props: { ...layer.props } });
}

const find = (editor: Editor, id: string) => editor.store.doc.overlays.find((o) => o.id === id);

export function deleteOverlay(editor: Editor, id: string): void {
  const o = find(editor, id);
  const next = removeOverlay(editor.store.doc, id);
  if (!o || !next) return;
  editor.store.commit(next, `Deleted ${o.layer.name}`);
  editor.select(null);
}

export function duplicateOverlay(editor: Editor, id: string): void {
  const o = find(editor, id);
  if (!o) return;
  const made = copyOverlay(editor.store.doc, o, editor.source.duration);
  editor.store.commit(made.doc, `Duplicated ${o.layer.name}`);
  editor.select({ kind: 'overlay', id: made.id });
}

let clipboard: EditOverlay | null = null;
export const canPaste = () => clipboard !== null;
export function copyToClipboard(editor: Editor, id: string): void {
  const o = find(editor, id);
  if (!o) return;
  clipboard = o;
  editor.store.say(`Copied ${o.layer.name}`);
}
/** Pastes the copied overlay at the playhead. */
export function pasteOverlay(editor: Editor): void {
  if (!clipboard) return;
  const made = copyOverlay(editor.store.doc, clipboard, editor.source.duration, editor.player.time);
  editor.store.commit(made.doc, `Pasted ${clipboard.layer.name}`);
  editor.select({ kind: 'overlay', id: made.id });
}

const ORDER_LABEL: Record<OrderMove, string> = { front: 'to the front', forward: 'forward', backward: 'backward', back: 'to the back' };
export function orderOverlay(editor: Editor, id: string, move: OrderMove): void {
  const o = find(editor, id);
  const next = reorderOverlay(editor.store.doc, id, move);
  if (o && next) editor.store.commit(next, `Moved ${o.layer.name} ${ORDER_LABEL[move]}`);
}

/** Selects an overlay, opens its settings and, when asked, puts the playhead where it starts. */
export function pickOverlay(editor: Editor, id: string, seek = false): void {
  editor.select({ kind: 'overlay', id });
  editor.show(ADDED_PANEL);
  const o = find(editor, id);
  const first = o ? overlayPieces(editor.store.doc, o)[0] : undefined;
  if (seek && first && (editor.player.time < first.from || editor.player.time > first.to)) editor.player.seek(first.from);
}

export function deleteSection(editor: Editor, id: string): void {
  const next = removeSection(editor.store.doc, id);
  if (!next) { editor.store.say('An edit keeps at least one layout.'); return; }
  editor.store.commit(next, 'Deleted a layout section');
  editor.select(null);
}
