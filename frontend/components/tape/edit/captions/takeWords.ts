'use client';

import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { onReachability } from '@/lib/net/reachability';
import type { CaptionLook } from '@/lib/edit/captionLook';
import { buildCues, type Cue } from '@/lib/edit/captions';
import type { WordChange } from '@/lib/edit/captionFixes';
import type { EditDoc } from '@/lib/edit/doc';
import type { TextWord } from '@/lib/edit/text';
import type { TranscriptLoad } from '../transcript/useTranscriptData';

/**
 * The take's words for captions, loaded once per page and shared by the
 * preview layer and the Captions panel; corrections (PATCH
 * /api/recordings/:id/transcript/words) update them everywhere at once and
 * tell the transcript panel through the `cue:transcript-words` event.
 * Saved caption styles (/api/caption-styles) live here too.
 */

export interface TakeWord extends TextWord { original?: string }
export const WORDS_EVENT = 'cue:transcript-words';
export interface WordsEventDetail { recordingId: string; words: TakeWord[] }

interface Entry { load: TranscriptLoad; subs: Set<(l: TranscriptLoad) => void>; started: boolean }
const entries = new Map<string, Entry>();
const RECHECK_MS = 20_000;
interface Reply { success?: boolean; status?: string; transcript?: { language?: string; words?: TakeWord[] } | null }

function entry(id: string): Entry {
  let e = entries.get(id);
  if (!e) { e = { load: { state: 'loading' }, subs: new Set(), started: false }; entries.set(id, e); }
  return e;
}

function publish(id: string, load: TranscriptLoad): void {
  const e = entry(id);
  e.load = load;
  e.subs.forEach((fn) => fn(load));
}

function fetchWords(id: string): void {
  void (api.get(`/api/recordings/${id}/transcript`) as Promise<Reply>).then((r) => {
    if (!r.success) { publish(id, { state: 'failed' }); entry(id).started = false; return; }
    if (r.transcript?.words) { publish(id, { state: 'ready', words: r.transcript.words, language: r.transcript.language ?? '' }); return; }
    const making = r.status === 'processing' || r.status === 'queued';
    publish(id, { state: 'none', making });
    if (making) window.setTimeout(() => fetchWords(id), RECHECK_MS);
  });
}

/** Try Again after a failed load, without reloading the page. */
export function retryTakeWords(id: string): void {
  const e = entry(id);
  if (e.load.state !== 'failed') return;
  e.started = true;
  publish(id, { state: 'loading' });
  fetchWords(id);
}

export function useTakeWords(recordingId: string): TranscriptLoad {
  const [load, setLoad] = useState<TranscriptLoad>(() => entry(recordingId).load);
  useEffect(() => {
    const e = entry(recordingId);
    e.subs.add(setLoad);
    setLoad(e.load);
    if (!e.started) { e.started = true; fetchWords(recordingId); }
    // Cue reachable again: a failed load runs again by itself.
    const off = onReachability((up) => { if (up) retryTakeWords(recordingId); });
    return () => { e.subs.delete(setLoad); off(); };
  }, [recordingId]);
  return load;
}

const NO_WORDS: TakeWord[] = [];
export const wordsOf = (load: TranscriptLoad): TakeWord[] => (load.state === 'ready' ? (load.words as TakeWord[]) : NO_WORDS);

/** The edit's cues, rebuilt when the words, clips, captions or canvas change. */
export function useCues(words: ReadonlyArray<TakeWord>, doc: EditDoc): Cue[] {
  return useMemo(() => buildCues(words, doc.clips, doc.captions, doc.format), [words, doc.clips, doc.captions, doc.format]);
}

/** Saves corrections to the take's transcript; null when saved, else the reason in plain words. */
export async function correctWords(recordingId: string, changes: WordChange[]): Promise<string | null> {
  if (!changes.length) return null;
  const r = (await api.patch(`/api/recordings/${recordingId}/transcript/words`, { changes })) as { success?: boolean; message?: string; words?: Array<{ i: number; text: string; original?: string }> };
  if (!r.success || !r.words) return plain(r.message, 'Could not save the correction. Check the connection and try again.');
  const e = entry(recordingId);
  if (e.load.state === 'ready') {
    const words = [...(e.load.words as TakeWord[])];
    for (const w of r.words) if (words[w.i]) words[w.i] = { ...words[w.i], text: w.text, original: w.original };
    publish(recordingId, { ...e.load, words });
    window.dispatchEvent(new CustomEvent<WordsEventDetail>(WORDS_EVENT, { detail: { recordingId, words } }));
  }
  return null;
}

/** The server's reason, or plain words when it could not be reached. */
const plain = (m: string | undefined, d: string) => (!m || /fetch|network/i.test(m) ? d : m);

export interface SavedStyle { id: string; name: string; look: CaptionLook }

export async function listStyles(): Promise<SavedStyle[]> {
  const r = (await api.get('/api/caption-styles')) as { success?: boolean; styles?: SavedStyle[] };
  return r.success && Array.isArray(r.styles) ? r.styles : [];
}

export async function saveStyle(name: string, look: CaptionLook): Promise<SavedStyle | string> {
  const r = (await api.post('/api/caption-styles', { name, look })) as { success?: boolean; style?: SavedStyle; message?: string };
  return r.success && r.style ? r.style : plain(r.message, 'Could not save the style. Check the connection and try again.');
}

export async function deleteStyle(id: string): Promise<boolean> {
  return Boolean(((await api.delete(`/api/caption-styles/${id}`)) as { success?: boolean }).success);
}
