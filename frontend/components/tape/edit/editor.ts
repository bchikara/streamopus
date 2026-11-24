import type { ComponentType } from 'react';
import type { EditSource, Pin } from '@/lib/edit/api';
import type { PlayerEngine, PlayerState } from '@/lib/edit/player/engine';
import type { EditStore } from './useEditDoc';
import type { EditorOps } from './useEditorOps';
import type { WordSource } from './captions/takeWords';
import type { SourceSet } from './sources/useSources';

/** What is picked: one clip, a stretch of EDITED time, something added on top (doc.overlays), a layout section (doc.layouts), an added sound (doc.sounds), or a cut between two clips (`id`: the clip after it; its transition is in doc.transitions). */
export type Selection = { kind: 'clip'; id: string } | { kind: 'range'; from: number; to: number } | { kind: 'overlay'; id: string } | { kind: 'layout'; id: string } | { kind: 'sound'; id: string } | { kind: 'join'; id: string } | null;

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
  /** The take's markers and chapters (SOURCE seconds). */
  pins: Pin[];
  /** Brings a right-hand panel to the front, by its id in panels.ts. */
  show: (panel: string) => void;
  /** Opens the Add a source dialog. */
  addSource: () => void;
  /** The take and the other takes and files of the show the edit plays from (sources/useSources.ts). */
  sources: SourceSet;
  /** Where the words of the take and of each added source sit, for the transcript and captions (captions/takeWords.ts). */
  wordSources: WordSource[];
}

/** A panel in the right-hand area. Add one to SIDE_PANELS in panels.ts. */
export interface SidePanel { id: string; label: string; Icon: ComponentType<{ size?: number }>; Panel: ComponentType<{ editor: Editor }> }
