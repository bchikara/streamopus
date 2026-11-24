'use client';

import { useCallback, useMemo, useRef } from 'react';
import { editedToSource, spans, sourceToEdited, type EditDoc } from '@/lib/edit/doc';
import type { WordChange } from '@/lib/edit/captionFixes';
import type { TextWord } from '@/lib/edit/text';
import { wordsInRange, type EditedRange } from '@/lib/edit/textMove';
import { BTN_SECONDARY } from '@/components/tape/ui';
import type { Editor, Selection } from '../editor';
import { useEditedTime } from '../usePlayer';
import { TranscriptPanel } from './TranscriptPanel';
import { useCleanupFetcher } from './useTranscriptData';
import { correctEditWords, retryEditWords, useEditWords } from '../captions/takeWords';

/**
 * The transcript panel inside the editor (listed in ../panels.ts): fetches
 * the take's words, follows the player, and turns every change into one
 * named undo step on the edit's document store. Replace saves word fixes to
 * each source's transcript (captions/takeWords.ts). The text selection and
 * the timeline agree: words picked here select their stretch of the timeline
 * (when they play in one stretch), and a range picked on the timeline selects
 * its words here.
 */

/** The timeline's selection and the words it covers, without echoing back what the text itself picked. */
function useSharedSelection(editor: Editor, words: ReadonlyArray<TextWord>) {
  const pushed = useRef<Selection>(null);
  const live = useRef(editor);
  live.current = editor;
  const onPickRange = useCallback((r: EditedRange | null) => {
    const e = live.current;
    if (!r) { if (pushed.current && e.selection === pushed.current) e.select(null); pushed.current = null; return; }
    const sel = e.selection;
    if (sel?.kind === 'range' && Math.abs(sel.from - r.from) < 0.0005 && Math.abs(sel.to - r.to) < 0.0005) return;
    const next: Selection = { kind: 'range', from: r.from, to: r.to };
    pushed.current = next;
    e.select(next);
  }, []);
  const sel = editor.selection;
  const doc = editor.store.doc;
  const picked = useMemo(() => (sel?.kind === 'range' && sel !== pushed.current ? wordsInRange(doc, words, sel.from, sel.to) : null), [sel, doc, words]);
  return { onPickRange, picked };
}

/** Where a source moment plays; when it was cut, where the edit picks up after it. */
function editedFor(doc: EditDoc, source: number): number {
  const at = sourceToEdited(doc, source);
  if (at !== null) return at;
  let best: { start: number; from: number } | null = null;
  for (const s of spans(doc)) if (s.clip.start >= source && (!best || s.clip.start < best.start)) best = { start: s.clip.start, from: s.from };
  return best ? best.from : 0;
}

const NO_WORDS: TextWord[] = [];
/** Whisper (small, CPU) took about as long as the take itself on the dev machine, more when other jobs ran; plus a minute to start. */
const TRANSCRIBE_RATIO = 1;

/** While the transcript is being made (by itself after an upload, or from the Library's button); the panel checks again on its own. */
function transcribingNote(durationSec: number): string {
  const min = Math.max(1, Math.round((durationSec * TRANSCRIBE_RATIO) / 60 + 1));
  return `Transcribing… (about ${min} min). The words show up here when it is done.`;
}
const NOTE = 'p-4 text-[14px] leading-relaxed text-[#4A4E55]';

export function EditorTranscript({ editor }: { editor: Editor }) {
  const { source, store, player, editId } = editor;
  // The take's words, then each added source's at its place on the source axis (captions/takeWords.ts).
  const { load, parts } = useEditWords(editor.wordSources);
  const retry = useCallback(() => retryEditWords(editor.wordSources), [editor.wordSources]);
  const cleanup = useCleanupFetcher(editId);
  const edited = useEditedTime(player, 10);
  const doc = store.doc;
  const sourceTime = useMemo(() => editedToSource(doc, edited), [doc, edited]);
  // A word's speaker label is the person's name today; ids are mapped too, for when the transcript carries them.
  const speakers = useMemo(() => Object.fromEntries(editor.sources.people.map((p) => [p.id, p.name])), [editor.sources.people]);
  const { commit, current } = store;
  const onChange = useCallback((next: EditDoc, label: string) => commit(next, label), [commit]);
  const onSeek = useCallback((sec: number) => player.seek(editedFor(current(), sec)), [player, current]);
  const onPlayFrom = useCallback((sec: number) => { player.seek(editedFor(current(), sec)); player.play(); }, [player, current]);
  const onCorrect = useCallback((changes: WordChange[]) => correctEditWords(parts, changes), [parts]);
  const words = load.state === 'ready' ? load.words : NO_WORDS;
  const shared = useSharedSelection(editor, words);

  if (load.state === 'loading') return <p role="status" className={NOTE}>Loading the transcript…</p>;
  if (load.state === 'failed') {
    return (
      <div className="space-y-3 p-4">
        <p role="status" className="text-[14px] text-[#4A4E55]">Could not load the transcript.</p>
        <button type="button" className={BTN_SECONDARY} onClick={retry}>Try again</button>
      </div>
    );
  }
  const none = load.state === 'none';
  const note = none ? (load.making ? transcribingNote(source.duration) :'This take has no transcript yet. Make one from the take\u2019s page in the Library to edit by text. Silences can be cleaned up without one.') : undefined;
  return <TranscriptPanel words={words} emptyNote={note} onCorrect={onCorrect} onPickRange={shared.onPickRange} picked={shared.picked} doc={doc} onChange={onChange} currentSourceTime={sourceTime} onSeek={onSeek} onPlayFrom={onPlayFrom} speakers={speakers} duration={source.duration} cleanup={cleanup} />;
}
