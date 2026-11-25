'use client';

import { useCallback, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { fileCuesOf } from '@/lib/edit/captions';
import type { FileChapter } from '@/lib/edit/captionFiles';
import type { EditDoc } from '@/lib/edit/doc';
import type { ExportKind, SubtitleChoice } from '@/lib/edit/exports';
import { FileDownloads, useEditCuesFor } from '../captions/FileDownloads';
import { useEditWords, wordsOf, type WordSource } from '../captions/takeWords';
import { BTN_SECONDARY, FOCUS } from '../../ui';

/**
 * Captions in the export sheet: burned in, a file next to the video, or a
 * track inside it, said plainly so nobody has to know the words.
 * References (design-inspiration): Premiere Pro's and DaVinci's caption
 * export (one choice between "burn into video", "create sidecar file" and
 * "embed in output file", each with what it means), YouTube Studio (an
 * uploaded caption file can be turned off by viewers and is searchable;
 * burned-in text is just picture), Descript (subtitles downloadable at once
 * from the same Export panel). Pattern adopted: state what the picture
 * already carries (the Captions panel decides that), then two independent
 * checkboxes with one line each on where that file is useful, and the instant
 * downloads one click away. Rejected: a three-way radio, because a file next
 * to the video and burned-in captions are often wanted together.
 */

/** What the export sheet knows about the words: where they come from, the chapters (EDITED seconds) and speaker names. */
export interface ExportText { sources: WordSource[]; chapters: FileChapter[]; names: Record<string, string> }

const LABEL = 'text-[13px] font-semibold text-black';
const HINT = 'text-[13px] leading-snug text-[#4A4E55]';

/** The words, cues and chosen file options for an export; `choice` is what goes into the export request. */
export function useExportCaptions(text: ExportText | undefined, doc: EditDoc) {
  const combined = useEditWords(text?.sources ?? []);
  const words = wordsOf(combined.load);
  const language = combined.load.state === 'ready' ? combined.load.language : '';
  const cuesFor = useEditCuesFor(words, doc);
  const [sidecar, setSidecar] = useState(false);
  const [track, setTrack] = useState(false);
  const count = useMemo(() => (words.length ? cuesFor('standard').length : 0), [words.length, cuesFor]);
  const choice = useCallback((kind: ExportKind): SubtitleChoice | undefined => {
    const wanted = sidecar || (track && kind === 'video');
    if (!wanted || !count || (kind !== 'video' && kind !== 'audio')) return undefined;
    // Files keep the subtitle standard, which is what upload sites and players expect.
    return { cues: fileCuesOf(cuesFor('standard')), sidecar, track: track && kind === 'video', ...(language ? { language } : {}) };
  }, [sidecar, track, count, cuesFor, language]);
  return { load: combined.load, cuesFor, count, sidecar, setSidecar, track, setTrack, choice };
}

type Captions = ReturnType<typeof useExportCaptions>;

function Check({ on, onChange, id, title, hint }: { on: boolean; onChange: (on: boolean) => void; id: string; title: string; hint: string }) {
  return (
    <label className="flex items-start gap-2.5 text-[13px] leading-snug">
      <input type="checkbox" data-testid={id} checked={on} onChange={(e) => onChange(e.target.checked)} className={`mt-0.5 h-4 w-4 accent-black ${FOCUS}`} />
      <span><span className="font-semibold">{title}</span> <span className="text-[#4A4E55]">{hint}</span></span>
    </label>
  );
}

export function CaptionsSection({ c, kind, burned, name, text }: { c: Captions; kind: ExportKind; burned: boolean; name: string; text: ExportText | undefined }) {
  const [open, setOpen] = useState(false);
  if (kind !== 'video' && kind !== 'audio') return null;
  if (c.load.state === 'loading') return null;
  const noun = kind === 'video' ? 'video' : 'audio';
  return (
    <div data-testid="export-captions" className="space-y-2">
      <p className={LABEL}>Captions</p>
      {c.load.state !== 'ready' || c.count === 0 ? (
        <p className={HINT}>{c.load.state === 'ready' ? 'No words are kept in this edit, so there are no captions to add.' : 'Captions come from the transcript. Make one from the take’s page in the Library to add them.'}</p>
      ) : (
        <>
          {kind === 'video' && (
            <p data-testid="export-burned" className={HINT}>
              {burned ? 'Burned in: drawn into the picture as you styled them, so everyone sees them everywhere and nobody can turn them off.' : 'Not in the picture: captions are off in the Captions panel.'}
            </p>
          )}
          <Check id="export-caption-file" on={c.sidecar} onChange={c.setSidecar} title={`Captions file next to the ${noun}`}
            hint="(SRT and VTT). Upload it with the video to YouTube, LinkedIn or Vimeo: viewers can turn captions on or off, and search reads them." />
          {kind === 'video' && (
            <Check id="export-caption-track" on={c.track} onChange={c.setTrack} title="Subtitle track inside the video file"
              hint="QuickTime, VLC, phones and TVs list it under subtitles. Social sites ignore it; give them the file." />
          )}
          <p className={HINT}>Both are timed to this edit at 42 characters a line, with your fixes; hidden words are left out.</p>
          <button type="button" data-testid="export-caption-downloads" aria-expanded={open} onClick={() => setOpen((v) => !v)} className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}>
            <Download size={13} aria-hidden /> Download captions or transcript now
          </button>
          {open && <FileDownloads name={name} layouts cuesFor={c.cuesFor} chapters={text?.chapters ?? []} names={text?.names} />}
        </>
      )}
    </div>
  );
}
