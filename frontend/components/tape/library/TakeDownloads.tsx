'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { takeFileCues, type FileChapter } from '@/lib/edit/captionFiles';
import { FileDownloads } from '../edit/captions/FileDownloads';
import type { Word } from './transcriptText';

/**
 * The raw take's captions and transcript as files, in the Library (Riverside's
 * TXT and SRT on the recording page, Descript's and Otter's transcript
 * formats): the same card and rules as the editor's (FileDownloads.tsx), over
 * the whole take, with the take's chapters as headings. Opened on demand, so
 * the chapters are asked for only then.
 */

interface Reply { success?: boolean; chapters?: Array<{ start: number; title: string }> }

export function TakeDownloads({ takeId, name, words }: { takeId: string; name: string; words: Word[] }) {
  const [chapters, setChapters] = useState<FileChapter[]>([]);
  useEffect(() => {
    let live = true;
    void (api.get(`/api/recordings/${takeId}/chapters`) as Promise<Reply>).then((r) => {
      if (live && r.success && Array.isArray(r.chapters)) setChapters(r.chapters.map((c) => ({ start: c.start, title: c.title })));
    }).catch(() => undefined);
    return () => { live = false; };
  }, [takeId]);
  const cuesFor = useCallback(() => takeFileCues(words), [words]);
  return <FileDownloads name={name || 'transcript'} layouts={false} cuesFor={cuesFor} chapters={chapters} />;
}
