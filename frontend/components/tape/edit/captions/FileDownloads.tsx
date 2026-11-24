'use client';

import { useCallback, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { fileCuesOf, type CaptionWordIn, type Cue } from '@/lib/edit/captions';
import { editFileCues, fileBase, paragraphsOf, transcriptDoc, transcriptMd, transcriptTxt, type FileChapter, type FileLayout } from '@/lib/edit/captionFiles';
import type { EditDoc } from '@/lib/edit/doc';
import { DOCX_TYPE, transcriptDocx } from '@/lib/edit/docx';
import { srtOf, vttOf } from '@/lib/edit/subtitleFile';
import { download } from '../../library/transcriptText';
import { FOCUS, LIST_CARD, SEGMENT, SEGMENTED } from '../../ui';

/**
 * Captions and transcript as files, made at the click (no render, no wait).
 * References (design-inspiration): Descript's Export > Subtitles / Transcript
 * (pick the format, two or three options that matter: speaker names,
 * timestamps, line length; the file comes at once), Riverside's one-click TXT
 * and SRT on the recording page, Otter's and Rev's transcripts (each turn
 * under the speaker's name and time). Pattern adopted: one white card, a row
 * per kind of file, each format a button that saves straight away, the few
 * options inline under it; what was saved is said in one calm line. Rejected:
 * a modal or a second "Export" step for files that take milliseconds to make.
 * Rules and research: lib/edit/captionFiles.ts.
 */

export interface FileDownloadsProps {
  /** File name without extension. */
  name: string;
  /** The cues in a layout ("as on the video" only when `layouts`); keep it stable (useCallback), it is called on change only. */
  cuesFor: (layout: FileLayout) => Cue[];
  /** Chapters where they start, in the same time as the cues. */
  chapters: ReadonlyArray<FileChapter>;
  /** Speaker labels to names. */
  names?: Readonly<Record<string, string>>;
  /** Offer "as on the video" next to the subtitle standard (the editor; a raw take has no burned-in look). */
  layouts: boolean;
}

const BTN = `inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-black bg-white px-3 py-1 text-[13px] font-medium text-black hover:bg-[#F6F7F8] disabled:opacity-50 ${FOCUS}`;
const CHECK = `h-4 w-4 accent-black ${FOCUS}`;
const HINT = 'text-[12px] leading-snug text-[#4A4E55]';

export function FileDownloads({ name, cuesFor, chapters, names, layouts }: FileDownloadsProps) {
  const [layout, setLayout] = useState<FileLayout>('standard');
  const [speakers, setSpeakers] = useState(false);
  const [timestamps, setTimestamps] = useState(true);
  const [said, setSaid] = useState('');
  const base = fileBase(name);
  const cues = useMemo(() => cuesFor(layouts ? layout : 'standard'), [cuesFor, layouts, layout]);
  const none = cues.length === 0;
  const hasSpeakers = cues.some((c) => c.speaker);
  const save = (file: string, body: string | Uint8Array, type: string) => { download(file, body, type); setSaid(`Saved ${file}`); };
  const captions = (kind: 'srt' | 'vtt') => {
    const list = fileCuesOf(cues, speakers && hasSpeakers ? names ?? {} : undefined);
    save(`${base}.${kind}`, kind === 'srt' ? srtOf(list) : vttOf(list), kind === 'srt' ? 'application/x-subrip' : 'text/vtt');
  };
  const transcript = (kind: 'txt' | 'md' | 'docx') => {
    // Paragraphs always come from the standard layout: the burned-in look does not change what was said.
    const doc = transcriptDoc(name, paragraphsOf(cuesFor('standard'), chapters, names), chapters, timestamps);
    if (kind === 'txt') save(`${base}.txt`, transcriptTxt(doc), 'text/plain');
    else if (kind === 'md') save(`${base}.md`, transcriptMd(doc), 'text/markdown');
    else save(`${base}.docx`, transcriptDocx(doc), DOCX_TYPE);
  };

  return (
    <div data-testid="caption-files" className={LIST_CARD}>
      <section aria-label="Captions file" className="space-y-2 px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="mr-auto text-[13px] font-semibold">Captions file</p>
          <button type="button" data-testid="caption-srt" disabled={none} onClick={() => captions('srt')} className={BTN}><Download size={13} aria-hidden /> SRT</button>
          <button type="button" data-testid="caption-vtt" disabled={none} onClick={() => captions('vtt')} className={BTN}><Download size={13} aria-hidden /> VTT</button>
        </div>
        {layouts && (
          <div className={`${SEGMENTED} !p-0.5`} role="radiogroup" aria-label="Lines in the file">
            <button type="button" role="radio" aria-checked={layout === 'standard'} onClick={() => setLayout('standard')} className={`${SEGMENT} flex-1 !px-2 !py-1 !text-[12px]`}>Subtitle standard</button>
            <button type="button" role="radio" aria-checked={layout === 'video'} onClick={() => setLayout('video')} className={`${SEGMENT} flex-1 !px-2 !py-1 !text-[12px]`}>As on the video</button>
          </div>
        )}
        <p className={HINT}>
          {layout === 'standard' || !layouts ? 'Up to 42 characters a line and 2 lines, what YouTube, LinkedIn and players expect. ' : 'The same captions, cut for cut, as drawn in the video. '}
          {layouts ? 'Timed to the edit, with your fixes; hidden words are left out.' : 'Timed to the whole take, with your fixes.'}
        </p>
        {hasSpeakers && (
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" data-testid="caption-speakers" checked={speakers} onChange={(e) => setSpeakers(e.target.checked)} className={CHECK} /> Speaker names
          </label>
        )}
      </section>
      <section aria-label="Transcript file" className="space-y-2 px-3 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <p className="mr-auto text-[13px] font-semibold">Transcript</p>
          <button type="button" data-testid="transcript-txt" disabled={none} onClick={() => transcript('txt')} className={BTN}><Download size={13} aria-hidden /> Text</button>
          <button type="button" data-testid="transcript-md" disabled={none} onClick={() => transcript('md')} className={BTN}><Download size={13} aria-hidden /> Markdown</button>
          <button type="button" data-testid="transcript-docx" disabled={none} onClick={() => transcript('docx')} className={BTN}><Download size={13} aria-hidden /> Word</button>
        </div>
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" data-testid="transcript-timestamps" checked={timestamps} onChange={(e) => setTimestamps(e.target.checked)} className={CHECK} /> Timestamps
        </label>
        <p className={HINT}>{hasSpeakers ? 'Each turn under the speaker’s name' : 'Paragraphs of what is said'}{chapters.length ? ', chapters as headings' : ''}.</p>
      </section>
      <p role="status" aria-live="polite" data-testid="caption-files-status" className={`px-3 py-1.5 ${HINT} ${said || none ? '' : 'sr-only'}`}>
        {none ? 'There are no words to save yet.' : said}
      </p>
    </div>
  );
}

/** The edit's cues for files, from the words and the parts of the document captions read. */
export function useEditCuesFor(words: ReadonlyArray<CaptionWordIn>, doc: Pick<EditDoc, 'clips' | 'captions' | 'format'>): (layout: FileLayout) => Cue[] {
  const { clips, captions, format } = doc;
  return useCallback((layout: FileLayout) => editFileCues(words, { clips, captions, format }, layout), [words, clips, captions, format]);
}
