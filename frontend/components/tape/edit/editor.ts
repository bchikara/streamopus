import type { ComponentType } from 'react';
import type { EditSource, Pin } from '@/lib/edit/api';
import type { PlayerEngine, PlayerState } from '@/lib/edit/player/engine';
import type { EditStore } from './useEditDoc';
import type { EditorOps } from './useEditorOps';

/** What is picked on the timeline: one clip, or a stretch of EDITED time. */
export type Selection = { kind: 'clip'; id: string } | { kind: 'range'; from: number; to: number } | null;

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
}

/** A panel in the right-hand area. Add one to SIDE_PANELS in panels.ts. */
export interface SidePanel { id: string; label: string; Icon: ComponentType<{ size?: number }>; Panel: ComponentType<{ editor: Editor }> }
