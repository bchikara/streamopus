import type { ComponentType } from 'react';
import type { EditSource, Pin } from '@/lib/edit/api';
import type { PlayerEngine, PlayerState } from '@/lib/edit/player/engine';
import type { EditStore } from './useEditDoc';
import type { EditorOps } from './useEditorOps';
import type { WordSource } from './captions/takeWords';
import type { SourceSet } from './sources/useSources';
import type { Item } from '@/lib/edit/selection';
import type { Marks } from './marks/useMarks';
import type { Keymap } from './keys/useKeymap';
import type { ChangeMark } from '@/lib/edit/collabView';
import type { Peer } from '@/lib/edit/collab';

/**
 * What is picked: one clip, a stretch of EDITED time, something added on top (doc.overlays), a layout section (doc.layouts), a camera switch (doc.angles, multicam/AngleRow.tsx), an added sound (doc.sounds), or a cut between two clips (`id`: the clip after it; its transition is in doc.transitions).
 * Also a marker (doc.markers or a studio mark, marks/useMarks.ts), a chapter (`key` recordingId:chapterId, lib/edit/chapters.ts),
 * or several clips, layers, sounds and markers at once (`many`, lib/edit/selection.ts; one item is always the single kind).
 */
export type Selection = { kind: 'clip'; id: string } | { kind: 'range'; from: number; to: number } | { kind: 'overlay'; id: string } | { kind: 'layout'; id: string } | { kind: 'angle'; id: string } | { kind: 'sound'; id: string } | { kind: 'join'; id: string }
  | { kind: 'marker'; id: string } | { kind: 'chapter'; key: string } | { kind: 'many'; items: Item[] } | null;

/**
 * Everything a part of the editor needs, in one object: the take, the
 * document store, the player, the selection and the edit commands. Panels,
 * tools and (later) the transcript, captions and export all take this and
 * nothing else.
 */
export interface Editor {
  editId: string;
  source: EditSource;
  store: EditStore;
  player: PlayerEngine;
  playing: PlayerState;
  selection: Selection;
  select: (s: Selection) => void;
  ops: EditorOps;
  /** The edit's markers and every chapter it shows (SOURCE seconds), for snapping. */
  pins: Pin[];
  /** Studio marks and the chapters of each take the edit plays from, with the commands that change chapters (marks/useMarks.ts). */
  marks: Marks;
  /** The keys as the person set them, for hints and the shortcut sheet (keys/useKeymap.ts). */
  keys: Keymap;
  /** Brings a right-hand panel to the front, by its id in panels.ts. */
  show: (panel: string) => void;
  /** Opens the Add a source dialog. */
  addSource: () => void;
  /** The take and the other takes and files of the show the edit plays from (sources/useSources.ts). */
  sources: SourceSet;
  /** Where the words of the take and of each added source sit, for the transcript and captions (captions/takeWords.ts). */
  wordSources: WordSource[];
  /** Everyone else with this edit open, with their playhead and selection (collab/useEditRoom.ts). */
  peers: Peer[];
  /** Stretches others just cut or brought back, shown in their colour for a few seconds (collab-coediting phase 2). */
  changeMarks: ChangeMark[];
}

/** A panel in the right-hand area. Add one to SIDE_PANELS in panels.ts. */
export interface SidePanel { id: string; label: string; Icon: ComponentType<{ size?: number }>; Panel: ComponentType<{ editor: Editor }> }
