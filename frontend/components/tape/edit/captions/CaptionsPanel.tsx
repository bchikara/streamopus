'use client';

import { useEffect, useMemo, useState } from 'react';
import { resolveLook } from '@/lib/edit/captionLook';
import { cueAt } from '@/lib/edit/captions';
import { chaptersInEdit } from '@/lib/edit/chapters';
import { Switch } from '@/components/tape/settings/parts';
import { BTN_SECONDARY, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { useEditorKit } from '../overlays/kit';
import { useEditedTime } from '../usePlayer';
import { FOCUS_EVENT } from './CaptionLayer';
import { StyleTab } from './StyleTab';
import { TextTab } from './TextTab';
import { useCaptionActions } from './useCaptionActions';
import { retryEditWords, useCues, useEditWords, wordsOf, type TakeWord } from './takeWords';
import { useEditCuesFor } from './FileDownloads';
import { LoadError } from '@/lib/net/loadError';
import { isReachable } from '@/lib/net/reachability';
import { LoadFailed } from '../../states/LoadFailed';
import { LinesSkeleton } from '../../states/Skeleton';

/**
 * The Captions panel (listed in ../panels.ts).
 * References (design-inspiration): Riverside's captions (one switch, click a
 * caption to style it: typeface, size, animation, colours, case, lines,
 * characters per line, position; presets saved per studio; "Correct all";
 * hide words from captions; SRT with line limits), Descript (captions are
 * the transcript, so fixing a word fixes it everywhere; SRT and VTT),
 * Submagic and CapCut (a gallery of animated styles that preview live, word
 * highlight, one word at a time). Research: docs/editor/EDITOR_RESEARCH.txt
 * sections 1.7, 3 (captions must be easy to fix and style; accuracy and
 * line breaks are the recurring complaint) and 6 items 12 and 16.
 * Line breaking and timing: lib/edit/captions.ts; looks: captionLook.ts.
 */

type Tab = 'style' | 'text';

/** What the caption and transcript files are made from: the edit's cues, its chapters where they play, and the people's names. */
export function useFileInputs(editor: Editor, words: ReadonlyArray<TakeWord>) {
  const cuesFor = useEditCuesFor(words, editor.store.doc);
  const lists = editor.marks.lists;
  const doc = editor.store.doc;
  const chapters = useMemo(() => chaptersInEdit(doc, lists).shown.map((ch) => ({ start: ch.edited, title: ch.title })), [doc, lists]);
  const people = editor.sources.people;
  const names = useMemo(() => Object.fromEntries(people.map((p) => [p.id, p.name])), [people]);
  return { cuesFor, chapters, names };
}

export function CaptionsPanel({ editor }: { editor: Editor }) {
  const { store, player } = editor;
  const combined = useEditWords(editor.wordSources);
  const load = combined.load;
  const words = wordsOf(load);
  const doc = store.doc;
  const cues = useCues(words, doc);
  const kit = useEditorKit();
  const look = resolveLook(doc.captions);
  const t = useEditedTime(player, 8);
  const [tab, setTab] = useState<Tab>('style');
  const [focusId, setFocusId] = useState<string | null>(null);
  const c = useCaptionActions(editor, words, cues, look, kit.brand, combined.parts);
  const files = useFileInputs(editor, words);
  useEffect(() => {
    const onFocus = (e: Event) => { setTab('text'); setFocusId((e as CustomEvent<string>).detail); };
    window.addEventListener(FOCUS_EVENT, onFocus);
    return () => window.removeEventListener(FOCUS_EVENT, onFocus);
  }, []);
  const { said, setSaid } = c;
  useEffect(() => { if (!said) return; const id = window.setTimeout(() => setSaid(null), said.undo ? 9000 : 4500); return () => window.clearTimeout(id); }, [said, setSaid]);
  const setOn = (on: boolean) => c.commit({ ...c.caps(), on }, on ? 'Captions on' : 'Captions off');

  if (load.state === 'loading') return <div className="p-4"><LinesSkeleton label="Loading the words" lines={5} /></div>;
  if (load.state === 'failed') return <div className="p-3"><LoadFailed error={new LoadError(isReachable() ? 'server' : 'offline')} what="the words for captions" onRetry={() => retryEditWords(editor.wordSources)} compact /></div>;
  if (load.state !== 'ready') {
    const text = load.making ? 'The transcript is being made. Captions show up when it is ready.' : 'Captions come from the transcript. Make one from the take’s page in the Library.';
    return <p role="status" className="p-4 text-[14px] leading-relaxed text-[#4A4E55]">{text}</p>;
  }
  const current = doc.captions.on ? cueAt(cues, t) : null;
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="captions-panel">
      <div className="space-y-2.5 border-b border-[#E3E5E8] bg-white p-3">
        <div className="flex items-center gap-3">
          <p className="min-w-0 flex-1 text-[14px] font-semibold">Show captions</p>
          <Switch label="Show captions" on={doc.captions.on} onChange={setOn} />
        </div>
        <div className={SEGMENTED} role="group" aria-label="Style or text">
          <button type="button" aria-pressed={tab === 'style'} onClick={() => setTab('style')} className={`${SEGMENT} flex-1 !px-3 !text-[13px]`}>Style</button>
          <button type="button" aria-pressed={tab === 'text'} onClick={() => setTab('text')} className={`${SEGMENT} flex-1 !px-3 !text-[13px]`}>Text</button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        {tab === 'style' ? (
          <StyleTab captions={doc.captions} e={c.lookEdit} apply={(item, style) => c.commit({ ...c.caps(), on: true, style, look: item.look }, `Caption style: ${item.name}`)} />
        ) : (
          <TextTab captions={doc.captions} cues={cues} words={words} currentId={current?.id ?? null} focusId={focusId} fixing={c.fixing} toggle={c.toggle} a={c.actions}
            name={store.name} onCaptions={c.commit} canHideSelection={editor.selection?.kind === 'range'} hideSelection={c.hideSelection} files={files} />
        )}
      </div>
      <div className="flex min-h-[44px] items-center gap-2 border-t border-[#E3E5E8] bg-white px-3 py-2">
        <p role="status" aria-live="polite" data-testid="captions-status" className="min-w-0 flex-1 text-[12px] leading-snug text-[#4A4E55]">
          {c.said?.text ?? (doc.captions.on ? `${cues.length} captions` : 'Captions are off. Pick a style to turn them on.')}
        </p>
        {c.said?.undo && <button type="button" className={`${BTN_SECONDARY} !px-3 !py-1 !text-[12px]`} onClick={c.said.undo} aria-label="Undo the correction">Undo</button>}
      </div>
    </div>
  );
}
