'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';
import type { EditCaptions } from '@/lib/edit/captionLook';
import type { Cue } from '@/lib/edit/captions';
import { unhide } from '@/lib/edit/captionFixes';
import { BTN_SECONDARY } from '@/components/tape/ui';
import { CueList, type CueActions } from './CueList';
import { FileDownloads, type FileDownloadsProps } from './FileDownloads';
import type { TakeWord } from './takeWords';

/**
 * The captions as text: fix words, break or join lines, hide what should not
 * be captioned, and download the edit's captions (SRT, VTT) or transcript
 * (text, Markdown, Word) at their times in the edit (FileDownloads.tsx).
 */

function Hidden({ captions, words, onShow }: { captions: EditCaptions; words: ReadonlyArray<TakeWord>; onShow: (next: EditCaptions) => void }) {
  const ranges = captions.hidden ?? [];
  if (!ranges.length) return null;
  return (
    <section aria-labelledby="cap-hidden" className="space-y-1.5 px-3 pb-3">
      <h3 id="cap-hidden" className="text-[13px] font-semibold">Hidden from captions</h3>
      <ul className="tape-list divide-y divide-[#E3E5E8] rounded-[16px] border-[1.5px] border-black bg-white">
        {ranges.map((r, k) => {
          const text = words.filter((w) => w.start >= r.start - 0.0005 && w.start < r.end - 0.0005).map((w) => w.text.trim()).join(' ');
          return (
            <li key={`${r.start}-${r.end}`} className="flex items-center gap-2 px-3 py-2">
              <span className="min-w-0 flex-1 truncate text-[13px] text-[#4A4E55]">{text || 'Words no longer in the transcript'}</span>
              <button type="button" className={`${BTN_SECONDARY} !px-2.5 !py-0.5 !text-[12px]`} onClick={() => onShow(unhide(captions, k))}>Show</button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export interface TextTabProps {
  captions: EditCaptions; cues: Cue[]; words: ReadonlyArray<TakeWord>; currentId: string | null; focusId: string | null;
  fixing: number | null; toggle: (i: number) => void; a: CueActions; name: string;
  onCaptions: (next: EditCaptions, label: string) => void; canHideSelection: boolean; hideSelection: () => void;
  /** For the files: the edit's cues in a layout, its chapters (EDITED seconds) and speaker names. */
  files: Omit<FileDownloadsProps, 'name' | 'layouts'>;
}

export function TextTab(p: TextTabProps) {
  const [saving, setSaving] = useState(false);
  return (
    <div className="flex min-h-full flex-col">
      <div className="space-y-2.5 border-b border-[#E3E5E8] bg-white p-2.5">
        <div className="flex flex-wrap gap-1.5">
          <button type="button" data-testid="caption-files-open" aria-expanded={saving} onClick={() => setSaving((v) => !v)} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}>
            <Download size={13} aria-hidden /> Download captions or transcript
          </button>
          {p.canHideSelection && <button type="button" className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`} onClick={p.hideSelection}>Hide in selection</button>}
        </div>
        {saving && <FileDownloads name={p.name} layouts {...p.files} />}
      </div>
      {p.cues.length === 0 ? <p className="p-4 text-[14px] text-[#4A4E55]">No words are kept in this edit, so there is nothing to caption.</p> : (
        <CueList cues={p.cues} currentId={p.currentId} fixing={p.fixing} toggle={p.toggle} words={p.words} a={p.a} focusId={p.focusId} />
      )}
      <Hidden captions={p.captions} words={p.words} onShow={(next) => p.onCaptions(next, 'Captions: showed hidden words')} />
    </div>
  );
}
