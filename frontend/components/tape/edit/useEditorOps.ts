'use client';

import { useMemo } from 'react';
import { clipLength, deleteRange, isGap, locate, moveClip, removeClip, restoreSection, spans, splitAt, spoken, totalLength, type Removed } from '@/lib/edit/doc';
import type { PlayerEngine } from '@/lib/edit/player/engine';
import type { Selection } from './editor';
import type { EditStore } from './useEditDoc';

/**
 * The edit commands, each one a named undo step. Buttons, keys and (later)
 * the transcript all call these, so a command behaves the same from anywhere.
 */

const KEEP_ONE = 'Keep at least one part of the take.';

export function useEditorOps(store: EditStore, player: PlayerEngine | null, selection: Selection, select: (s: Selection) => void) {
  // Things added on top (overlays, layout sections) have their own commands in overlays/ops.ts; Delete reaches them through `remove`.
  return useMemo(() => {
    const doc = store.doc;
    const at = () => player?.time ?? 0;
    return {
      /** Cut the clip under the playhead in two. */
      split() {
        const next = splitAt(doc, at());
        if (next) store.commit(next, 'Split'); else store.say('Move the playhead inside a clip to split it.');
      },
      /** Remove the selected clip or range; what follows closes up. */
      remove() {
        if (selection?.kind !== 'range' && selection?.kind !== 'clip') return;
        if (selection.kind === 'range') {
          const next = deleteRange(doc, selection.from, selection.to);
          if (!next) { store.say(KEEP_ONE); return; }
          store.commit(next, `Deleted ${spoken(Math.abs(selection.to - selection.from))}`);
          player?.seek(Math.min(selection.from, selection.to));
        } else {
          const span = spans(doc).find((s) => s.clip.id === selection.id);
          const next = removeClip(doc, selection.id);
          if (!span || !next) { store.say(KEEP_ONE); return; }
          store.commit(next, isGap(span.clip) ? `Closed a ${spoken(clipLength(span.clip))} gap` : `Deleted ${spoken(clipLength(span.clip))}`);
          player?.seek(span.from);
        }
        select(null);
      },
      /** Bring a removed part of the take back. */
      restore(gap: Removed) {
        const next = restoreSection(doc, gap.start, gap.end);
        if (next) store.commit(next, `Restored ${spoken(gap.end - gap.start)}`);
      },
      /** Move the selected clip one place earlier (-1) or later (+1). */
      nudgeClip(dir: -1 | 1) {
        if (selection?.kind !== 'clip') return;
        const from = doc.clips.findIndex((c) => c.id === selection.id);
        const next = from < 0 ? null : moveClip(doc, selection.id, from + dir);
        if (next) store.commit(next, 'Moved a clip');
      },
      /** I and O: start or end the selected range at the playhead. */
      mark(edge: 'in' | 'out') {
        const t = at();
        const total = totalLength(doc);
        const range = selection?.kind === 'range' ? { from: Math.min(selection.from, selection.to), to: Math.max(selection.from, selection.to) } : null;
        if (edge === 'in') select({ kind: 'range', from: t, to: range && range.to > t ? range.to : total });
        else select({ kind: 'range', from: range && range.from < t ? range.from : 0, to: t });
      },
      /** Select the clip under the playhead. */
      selectAtPlayhead() {
        const hit = locate(doc, at());
        if (hit) select({ kind: 'clip', id: hit.clip.id });
      },
    };
  }, [store, player, selection, select]);
}

export type EditorOps = ReturnType<typeof useEditorOps>;
