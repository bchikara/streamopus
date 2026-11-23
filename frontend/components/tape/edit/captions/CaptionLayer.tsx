'use client';

import { useMemo } from 'react';
import { resolveLook } from '@/lib/edit/captionLook';
import { cueAt } from '@/lib/edit/captions';
import { FONTS, fontsHref } from '@/lib/stage/brand';
import type { Editor } from '../editor';
import { useEditorKit } from '../overlays/kit';
import { useEditedTime } from '../usePlayer';
import { CaptionText } from './CaptionText';
import { useCues, useEditWords, wordsOf } from './takeWords';

/**
 * The captions on the preview canvas (Preview's `captions` slot), held to
 * the editor's clock at up to 60 updates a second so word highlights land on
 * the word. Clicking the caption opens the Captions panel at that line, the
 * way Riverside and Descript let you click captions on the canvas to fix
 * them.
 */

export const CAPTIONS_PANEL = 'captions';
export const FOCUS_EVENT = 'cue:caption-focus';

const NOTO = 'https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@400;700;900&family=Noto+Sans+JP:wght@400;700;900&display=swap';
const NEEDS_NOTO = /[ऀ-ॿ぀-ヿ一-鿿]/u;

export function CaptionLayer({ editor }: { editor: Editor }) {
  const { store, player } = editor;
  const doc = store.doc;
  // The take's words and each added source's, on the source axis (captions follow every source).
  const words = wordsOf(useEditWords(editor.wordSources).load);
  const cues = useCues(words, doc);
  const t = useEditedTime(player, 60);
  const kit = useEditorKit();
  const look = resolveLook(doc.captions);
  const href = useMemo(() => fontsHref(kit.brand, (FONTS as readonly string[]).includes(look.font) ? [look.font] : []), [kit.brand, look.font]);
  const noto = useMemo(() => cues.some((c) => NEEDS_NOTO.test(c.text)), [cues]);
  if (!doc.captions.on || cues.length === 0) return null;
  const cue = cueAt(cues, t);
  const open = () => {
    if (!cue) return;
    editor.show(CAPTIONS_PANEL);
    window.setTimeout(() => window.dispatchEvent(new CustomEvent(FOCUS_EVENT, { detail: cue.id })), 0);
  };
  return (
    <>
      <link rel="stylesheet" href={href} />
      {noto && <link rel="stylesheet" href={NOTO} />}
      {cue && (
        <div className="pointer-events-auto cursor-pointer" onClick={open} title="Edit captions">
          <CaptionText cue={cue} look={look} format={doc.format} t={t} brand={kit.brand} testId="caption-cue" />
        </div>
      )}
    </>
  );
}
