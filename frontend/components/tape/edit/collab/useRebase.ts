'use client';

import { useCallback, useMemo, useState } from 'react';
import type { EditDoc } from '@/lib/edit/doc';
import { firstName } from '@/lib/edit/collab';
import { changedKeys, merge3, partsText, stable, withParts } from '@/lib/edit/merge';
import type { Origin, Rebased, Stored } from '../useAutosave';

/**
 * Merging someone else's saved changes into the editor (collab-coediting,
 * phase 1). Figma's and Google Docs' rule: their change simply appears, with
 * one calm line saying who changed what; nothing blocks and nothing is
 * reloaded. When both changed the same part differently, theirs is kept (it
 * is already saved; overwriting it silently is the one thing never allowed)
 * and this editor's version of that part waits in `clash` for "Use mine".
 */

export interface Clash { by: string; parts: string; names: string[]; mine: EditDoc }

interface Refs {
  committed: { current: EditDoc }; latest: { current: EditDoc }; dragFrom: { current: EditDoc | null }; nameRef: { current: string };
  setDoc: (d: EditDoc) => void; setName: (n: string) => void; say: (text: string) => void;
}

const listText = (names: string[]): string => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} and more`);

/** The name after a merge: one side's rename wins when only one side renamed; both renamed differently keeps theirs. */
function mergedName(base: string, theirs: string, mine: string): { name: string; clash: boolean } {
  if (mine === base || mine === theirs) return { name: theirs, clash: false };
  if (theirs === base) return { name: mine, clash: false };
  return { name: theirs, clash: true };
}

export function useRebase(r: Refs) {
  const [clash, setClash] = useState<Clash | null>(null);
  const { committed, latest, dragFrom, nameRef, setDoc, setName, say } = r;

  /** Their stored edit becomes the base; my unsaved changes are put on top of it. Answers what still needs saving. */
  const rebase = useCallback((base: Stored, theirs: Stored, by: Origin | null): Rebased => {
    const mine = committed.current;
    const m = merge3(base.doc, theirs.doc, mine);
    committed.current = m.doc;
    // A drag in progress keeps showing; it lands on the merged document when it ends (`landed`).
    if (!dragFrom.current) { latest.current = m.doc; setDoc(m.doc); }
    const n = mergedName(base.name, theirs.name, nameRef.current);
    if (n.name !== nameRef.current) { nameRef.current = n.name; setName(n.name); }
    const who = by ? firstName(by.name) : 'Someone';
    const changed = changedKeys(base.doc, theirs.doc);
    if (m.conflicts.length) {
      const parts = listText(m.conflicts);
      // The bar says it (ClashBar); no second line.
      setClash({ by: who, parts, names: m.conflicts, mine });
    } else if (m.overlaps.length) say(`${who} cut the same part too. Both cuts are kept.`);
    else if (changed.length) say(`${who} changed ${partsText(changed)}`);
    else if (theirs.name !== base.name) say(n.clash ? `${who} renamed the edit too. Their name is kept.` : `${who} renamed the edit`);
    return { doc: stable(m.doc) !== stable(theirs.doc), name: n.name !== theirs.name };
  }, [committed, latest, dragFrom, nameRef, setDoc, setName, say]);

  /** The end of a drag: what it made, on top of anything merged in while it was in progress. */
  const landed = useCallback((dragged: EditDoc): EditDoc => {
    const from = dragFrom.current;
    dragFrom.current = null;
    return from && committed.current !== from ? merge3(from, committed.current, dragged).doc : dragged;
  }, [committed, dragFrom]);

  /** Undo/redo from `from` to `to`: exact when nothing else changed since, else only the parts that step touched. */
  const toward = useCallback((from: EditDoc, to: EditDoc): EditDoc => (committed.current === from ? to : merge3(from, committed.current, to).doc), [committed]);

  /** My version of the clashing parts, on today's document; clears the clash. */
  const mine = useCallback((): EditDoc | null => {
    if (!clash) return null;
    setClash(null);
    return withParts(committed.current, clash.mine, clash.names);
  }, [clash, committed]);
  const dismiss = useCallback(() => setClash(null), []);

  return useMemo(() => ({ rebase, landed, toward, mine, dismiss, clash }), [rebase, landed, toward, mine, dismiss, clash]);
}
