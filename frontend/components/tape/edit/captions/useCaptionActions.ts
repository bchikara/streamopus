'use client';

import { useCallback, useMemo, useState } from 'react';
import type { CaptionLook, EditCaptions } from '@/lib/edit/captionLook';
import { buildCues, type Cue } from '@/lib/edit/captions';
import { corrections, hide, joinNext, setFix, sourceRanges, withLook, type WordChange } from '@/lib/edit/captionFixes';
import type { Editor } from '../editor';
import type { CueActions } from './CueList';
import type { LookEdit } from './LookControls';
import { correctEditWords, type TakeWord, type WordPart } from './takeWords';

/**
 * What the Captions panel does. Look and caption fixes change the edit's
 * document (one undo step each, saved with the edit); word corrections
 * change the take's transcript (every edit and download), so they get their
 * own Undo next to the message instead of the editor's undo.
 */

export interface Said { text: string; undo?: () => void }

/** `parts`: where each source's words sit in `words` (takeWords.ts useEditWords), so a correction is saved to its own source's transcript. */
export function useCaptionActions(editor: Editor, words: ReadonlyArray<TakeWord>, cues: Cue[], look: CaptionLook, brand: LookEdit['brand'], parts?: WordPart[]) {
  const { store, player, source } = editor;
  const where = useMemo(() => parts ?? [{ id: source.recordingId, from: 0, count: words.length }], [parts, source.recordingId, words.length]);
  const [said, setSaid] = useState<Said | null>(null);
  const [fixing, setFixing] = useState<number | null>(null);
  const caps = useCallback(() => store.current().captions, [store]);
  const commit = useCallback((next: EditCaptions, label: string) => store.commit({ ...store.current(), captions: next }, label), [store]);

  const lookEdit: LookEdit = useMemo(() => ({
    look, format: store.doc.format, brand,
    set: (patch, label) => commit(withLook(caps(), patch), label),
    live: (patch) => store.preview({ ...store.current(), captions: withLook(caps(), patch) }),
    done: (label) => store.settle(label),
  }), [look, store, brand, commit, caps]);

  const sendFixes = useCallback(async (changes: WordChange[], again: WordChange[]) => {
    const problem = await correctEditWords(where, changes);
    if (problem) { setSaid({ text: problem }); return; }
    const n = changes.length;
    setSaid({ text: `Fixed ${n === 1 ? `“${changes[0].to}”` : `${n} words`} everywhere in this take.`, undo: again.length ? () => { void correctEditWords(where, again).then((p) => setSaid({ text: p ?? 'Correction undone.' })); } : undefined });
  }, [where]);

  const at = useCallback((i: number) => words[i]?.start ?? 0, [words]);
  const actions: CueActions = useMemo(() => ({
    fix: (i, text, all) => {
      const changes = corrections(words, i, text, all);
      setFixing(null);
      void sendFixes(changes, changes.map((c) => ({ i: c.i, from: c.to, to: c.from })));
    },
    newLine: (i) => { commit(setFix(caps(), 'lineBreaks', at(i), true), 'Captions: new line'); setFixing(null); },
    newCue: (i) => { commit(setFix(caps(), 'splits', at(i), true), 'Captions: new caption'); setFixing(null); },
    hideWord: (i) => { commit(hide(caps(), at(i), at(i) + 0.001), 'Captions: hid a word'); setFixing(null); },
    close: () => setFixing(null),
    seek: (edited) => player.seek(edited),
    joinNext: (cue) => {
      const k = cues.findIndex((c) => c.id === cue.id);
      const next = cues[k + 1];
      if (!next) return;
      if (next.run !== cue.run) { setSaid({ text: 'There is a cut between these two, so they stay apart.' }); return; }
      const joined = joinNext(caps(), next);
      const doc = store.current();
      const first = next.lines[0].words[0].index;
      if (buildCues(words, doc.clips, joined, doc.format).some((c) => c.lines[0].words[0].index === first)) { setSaid({ text: 'Too long for one caption. Allow two lines or more letters a line first.' }); return; }
      commit(joined, 'Captions: joined');
    },
    hideCue: (cue) => {
      const ws = cue.lines.flatMap((l) => l.words);
      commit(hide(caps(), ws[0].source, ws[ws.length - 1].source + 0.001), 'Captions: hid a caption');
    },
  }), [words, cues, caps, commit, at, sendFixes, player, store]);

  const toggle = useCallback((i: number) => setFixing((f) => (f === i ? null : i)), []);
  const hideSelection = useCallback(() => {
    const s = editor.selection;
    if (s?.kind !== 'range') return;
    let next = caps();
    for (const r of sourceRanges(store.current().clips, s.from, s.to)) next = hide(next, r.start, r.end);
    commit(next, 'Captions: hid the selection');
  }, [editor.selection, caps, commit, store]);

  return { lookEdit, actions, said, setSaid, fixing, toggle, hideSelection, commit, caps };
}
