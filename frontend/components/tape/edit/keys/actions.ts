import { FRAME_SEC, spans } from '@/lib/edit/doc';
import { nextStop } from '@/lib/edit/markers';
import type { OrderMove } from '@/lib/edit/overlays';
import type { Editor } from '../editor';
import { addChapterHere, addMarkerHere, deleteChapter, deleteMarker, jumpMark } from '../marks/ops';
import { deleteOverlay, deleteSection, duplicateOverlay, orderOverlay } from '../overlays/ops';
import { copyGroup, deleteGroup, duplicateGroup, hasCopied, liftGroup, liftStretch, nudgeGroup, pasteGroup, selectAll } from '../selection/ops';
import { deleteSound, duplicateSound, splitSoundAtPlayhead } from '../sound/ops';
import type { TimelineView } from '../timeline/useTimelineView';
import { removeTransition } from '../transitions/ops';
import { requestTranscriptFind } from '../transcript/useFind';
import { extendHere, nudgeCut, openTrimmer, trimHere } from '../trim/session';
import { angleByKey, cutAngle, deleteAngle } from '../multicam/ops';

/**
 * What each action in lib/edit/keymap.ts does. One function per action id;
 * an action that does not apply to what is selected answers false, so the
 * key press is left to the browser. Keys are bound in the keymap, never here.
 */

export interface KeyCtx { editor: Editor; view: TimelineView | null; onHelp: () => void }
type Run = (c: KeyCtx) => boolean | void;

/** Delete: whatever is selected, the way a single delete of it works. */
function remove({ editor }: KeyCtx): boolean {
  const sel = editor.selection;
  if (!sel) return false;
  switch (sel.kind) {
    case 'many': return deleteGroup(editor);
    case 'overlay': deleteOverlay(editor, sel.id); return true;
    case 'sound': deleteSound(editor, sel.id); return true;
    case 'layout': deleteSection(editor, sel.id); return true;
    case 'angle': deleteAngle(editor, sel.id); return true;
    case 'join': removeTransition(editor, sel.id); return true;
    case 'marker': deleteMarker(editor, sel.id); return true;
    case 'chapter': void deleteChapter(editor, sel.key); return true;
    default: editor.ops.remove(); return true;
  }
}

/** Lift (Premiere's Delete): clips leave a gap; a stretch leaves a gap as long; anything else is deleted as usual. */
function lift(c: KeyCtx): boolean {
  const sel = c.editor.selection;
  if (sel?.kind === 'range') return liftStretch(c.editor, sel.from, sel.to);
  if (sel?.kind === 'clip' || sel?.kind === 'many') return liftGroup(c.editor);
  return remove(c);
}

function nudge({ editor }: KeyCtx, dir: -1 | 1): boolean {
  const kind = editor.selection?.kind;
  if (kind === 'clip') { editor.ops.nudgeClip(dir); return true; }
  if (kind === 'many' || kind === 'overlay' || kind === 'sound' || kind === 'marker') { nudgeGroup(editor, dir * FRAME_SEC); return true; }
  return false;
}

function duplicate({ editor }: KeyCtx): boolean {
  const sel = editor.selection;
  if (sel?.kind === 'overlay') { duplicateOverlay(editor, sel.id); return true; }
  if (sel?.kind === 'sound') { duplicateSound(editor, sel.id); return true; }
  return duplicateGroup(editor);
}

function paste({ editor }: KeyCtx): boolean {
  if (hasCopied()) return pasteGroup(editor);
  editor.store.say('Nothing is copied yet. Select clips, layers, sounds or markers and copy them first.');
  return true;
}

function order({ editor }: KeyCtx, move: OrderMove): boolean {
  if (editor.selection?.kind !== 'overlay') return false;
  orderOverlay(editor, editor.selection.id, move);
  return true;
}

function cut({ editor }: KeyCtx, dir: 1 | -1): void {
  const to = nextStop(spans(editor.store.doc).flatMap((s) => [s.from, s.to]), editor.player.time, dir);
  if (to === null) return;
  editor.player.pause();
  editor.player.seek(to);
}

function split({ editor }: KeyCtx): void {
  const sel = editor.selection;
  if (sel?.kind === 'sound' && splitSoundAtPlayhead(editor, sel.id)) return;
  editor.ops.split();
}

/** A number key: that camera (0 the layout) at the playhead; false when the take has no such angle, so the key does nothing else. */
function camera({ editor }: KeyCtx, n: number, mode: 'cut' | 'switch'): boolean {
  const cam = angleByKey(editor, n);
  return cam !== null && cutAngle(editor, cam, mode);
}

export const RUN: Record<string, Run> = {
  'play.toggle': ({ editor }) => editor.player.toggle(),
  'play.forward': ({ editor }) => editor.player.shuttle(1),
  'play.backward': ({ editor }) => editor.player.shuttle(-1),
  'play.stop': ({ editor }) => editor.player.pause(),
  'step.back': ({ editor }) => editor.player.step(-FRAME_SEC),
  'step.forward': ({ editor }) => editor.player.step(FRAME_SEC),
  'step.backSecond': ({ editor }) => editor.player.step(-1),
  'step.forwardSecond': ({ editor }) => editor.player.step(1),
  'go.start': ({ editor }) => { editor.player.pause(); editor.player.seek(0); },
  'go.end': ({ editor }) => { editor.player.pause(); editor.player.seek(editor.player.length); },
  'go.prevCut': (c) => cut(c, -1),
  'go.nextCut': (c) => cut(c, 1),
  'edit.split': split,
  'edit.markIn': ({ editor }) => editor.ops.mark('in'),
  'edit.markOut': ({ editor }) => editor.ops.mark('out'),
  'edit.delete': remove,
  'edit.lift': lift,
  'edit.nudgeEarlier': (c) => nudge(c, -1),
  'edit.nudgeLater': (c) => nudge(c, 1),
  'edit.undo': ({ editor }) => editor.store.undo(),
  'edit.redo': ({ editor }) => editor.store.redo(),
  'trim.startToPlayhead': ({ editor }) => trimHere(editor, 'start', true),
  'trim.endToPlayhead': ({ editor }) => trimHere(editor, 'end', true),
  'trim.startToPlayheadKeep': ({ editor }) => trimHere(editor, 'start', false),
  'trim.endToPlayheadKeep': ({ editor }) => trimHere(editor, 'end', false),
  'trim.extend': ({ editor }) => extendHere(editor),
  'trim.cutEarlier': ({ editor }) => nudgeCut(editor, -1),
  'trim.cutLater': ({ editor }) => nudgeCut(editor, 1),
  'trim.precision': ({ editor }) => openTrimmer(editor, 'roll'),
  'trim.slip': ({ editor }) => openTrimmer(editor, 'slip'),
  'trim.slide': ({ editor }) => openTrimmer(editor, 'slide'),
  'select.all': ({ editor }) => selectAll(editor),
  'select.none': ({ editor }) => editor.select(null),
  'edit.copy': ({ editor }) => copyGroup(editor),
  'edit.paste': paste,
  'edit.duplicate': duplicate,
  'text.find': ({ editor }) => { editor.show('transcript'); requestTranscriptFind(); },
  'order.forward': (c) => order(c, 'forward'),
  'order.backward': (c) => order(c, 'backward'),
  'order.front': (c) => order(c, 'front'),
  'order.back': (c) => order(c, 'back'),
  'marker.add': ({ editor }) => { addMarkerHere(editor); },
  'marker.next': ({ editor }) => jumpMark(editor, 1),
  'marker.prev': ({ editor }) => jumpMark(editor, -1),
  'chapter.add': ({ editor }) => { void addChapterHere(editor); },
  'view.zoomIn': ({ view }) => view?.zoomBy(1.5),
  'view.zoomOut': ({ view }) => view?.zoomBy(1 / 1.5),
  'view.fit': ({ view }) => view?.fit(),
  'help.keys': ({ onHelp }) => onHelp(),
  ...Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((n): Array<[string, Run]> => [[`angle.cut${n}`, (c) => camera(c, n, 'cut')], [`angle.switch${n}`, (c) => camera(c, n, 'switch')]])),
};

/** Runs an action; true when it applied (the key press is then consumed). */
export function runAction(id: string, c: KeyCtx): boolean {
  const run = RUN[id];
  if (!run) return false;
  return run(c) !== false;
}
