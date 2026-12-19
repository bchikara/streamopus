'use client';

import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { onReachability } from '@/lib/net/reachability';
import type { CaptionLook } from '@/lib/edit/captionLook';
import { buildCues, type Cue } from '@/lib/edit/captions';
import type { WordChange } from '@/lib/edit/captionFixes';
import type { EditDoc } from '@/lib/edit/doc';
import { showSpeakers, type SpeakerEntry } from '@/lib/edit/speakers';
import type { TextWord } from '@/lib/edit/text';
import type { TranscriptLoad } from '../transcript/useTranscriptData';

/**
 * The take's words for captions, loaded once per page and shared by the
 * preview layer and the Captions panel; corrections (PATCH
 * /api/recordings/:id/transcript/words) update them everywhere at once and
 * tell the transcript panel through the `cue:transcript-words` event.
 * Saved caption styles (/api/caption-styles) live here too.
 *
 * Co-editing (collab-coediting phase 2): another editor's corrections arrive
 * live (`edit:words`, collab/useEditRoom.ts -> applyWordFixes) and show here
 * like one's own. Each carries the transcript's correction number; a number
 * skipped means one was missed, and the words are read again.
 */

export interface TakeWord extends TextWord { original?: string }
export const WORDS_EVENT = 'cue:transcript-words';
export interface WordsEventDetail { recordingId: string; words: TakeWord[] }

interface Entry { load: TranscriptLoad; subs: Set<(l: TranscriptLoad) => void>; started: boolean; /** The last correction number seen (backend Transcript.wordsRev). */ rev: number }
const entries = new Map<string, Entry>();
const RECHECK_MS = 20_000;
interface Reply { success?: boolean; status?: string; transcript?: { language?: string; words?: TakeWord[]; speakers?: SpeakerEntry[]; fillers?: Array<[number, number]>; wordsRev?: number } | null }

function entry(id: string): Entry {
  let e = entries.get(id);
  if (!e) { e = { load: { state: 'loading' }, subs: new Set(), started: false, rev: 0 }; entries.set(id, e); }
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
    const t = r.transcript;
    // Words carry the names chosen for their speakers; the stored label stays in speakerId (lib/edit/speakers.ts).
    if (t?.words) { entry(id).rev = t.wordsRev ?? 0; publish(id, { state: 'ready', words: showSpeakers(t.words, t.speakers), language: t.language ?? '', fillers: t.fillers ?? [], speakers: t.speakers ?? [] }); return; }
    const making = r.status === 'processing' || r.status === 'queued';
    publish(id, { state: 'none', making });
    if (making) window.setTimeout(() => fetchWords(id), RECHECK_MS);
  });
}

/** Corrected words, by index, into a loaded list; tells the transcript panel. */
function putWords(id: string, fixes: ReadonlyArray<{ i: number; text: string; original?: string }>): void {
  const e = entry(id);
  if (e.load.state !== 'ready' || fixes.length === 0) return;
  const words = [...(e.load.words as TakeWord[])];
  for (const w of fixes) if (words[w.i]) words[w.i] = { ...words[w.i], text: w.text, original: w.original };
  publish(id, { ...e.load, words });
  window.dispatchEvent(new CustomEvent<WordsEventDetail>(WORDS_EVENT, { detail: { recordingId: id, words } }));
}

/**
 * Another editor's corrections (`edit:words`): applied when they are the next
 * ones; ignored when already here (one's own, or seen); a gap reads the words
 * again. Answers what happened.
 */
export function applyWordFixes(id: string, rev: number, fixes: ReadonlyArray<{ i: number; text: string; original?: string }>): 'applied' | 'reread' | 'ignored' {
  const e = entries.get(id);
  if (!e || e.load.state !== 'ready' || rev <= e.rev) return 'ignored';
  if (rev !== e.rev + 1) { fetchWords(id); return 'reread'; }
  e.rev = rev;
  putWords(id, fixes);
  return 'applied';
}

/** Back after a drop: every loaded transcript is read again, in case a correction was missed. */
export function rereadTakeWords(): void {
  for (const [id, e] of entries) if (e.load.state === 'ready') fetchWords(id);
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

/** A source whose words are part of the edit: its recording id and where it starts on the source axis (lib/edit/doc.ts SOURCE_STRIDE). The edit's own take is first, at 0. */
export interface WordSource { id: string; at: number }
/** Where each source's words sit in the combined list. */
export interface WordPart { id: string; from: number; count: number }
export interface EditWords { load: TranscriptLoad; parts: WordPart[] }

/**
 * The words of the edit's take and of every added source, one list on the source axis, in its order:
 * what captions, the transcript and corrections read. It is ready as soon as the take's own words are
 * (or the take has none); an added source whose transcript is not there yet simply adds no words.
 */
export function combineWords(list: ReadonlyArray<WordSource>, loadOf: (id: string) => TranscriptLoad): EditWords {
  const main = list[0] ? loadOf(list[0].id) : ({ state: 'none', making: false } as TranscriptLoad);
  if (main.state === 'loading' || main.state === 'failed') return { load: main, parts: [] };
  const words: TakeWord[] = [];
  const parts: WordPart[] = [];
  const fillers: Array<[number, number]> = [];
  let making = main.state === 'none' && main.making;
  for (const src of [...list].sort((a, b) => a.at - b.at)) {
    const load = loadOf(src.id);
    if (load.state === 'none' && load.making) making = true;
    const own = wordsOf(load);
    parts.push({ id: src.id, from: words.length, count: own.length });
    if (load.state === 'ready') for (const [f, n] of load.fillers ?? []) fillers.push([f + words.length, n]);
    for (const w of own) words.push(src.at ? { ...w, start: w.start + src.at, end: w.end + src.at } : w);
  }
  if (words.length === 0) return { load: { state: 'none', making }, parts };
  return { load: { state: 'ready', words, language: main.state === 'ready' ? main.language : '', fillers }, parts };
}

export function useEditWords(list: ReadonlyArray<WordSource>): EditWords {
  const key = list.map((s) => `${s.id}@${s.at}`).join(',');
  const [, setTick] = useState(0);
  useEffect(() => {
    const bump = () => setTick((n) => n + 1);
    const offs = list.map((src) => {
      const e = entry(src.id);
      e.subs.add(bump);
      if (!e.started) { e.started = true; fetchWords(src.id); }
      return () => e.subs.delete(bump);
    });
    const off = onReachability((up) => { if (up) list.forEach((src) => retryTakeWords(src.id)); });
    bump();
    return () => { offs.forEach((f) => f()); off(); };
    // `key` stands for the list: the same sources at the same places.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return combineWords(list, (id) => entry(id).load);
}

/** Try again for every source whose words failed to load. */
export const retryEditWords = (list: ReadonlyArray<WordSource>): void => list.forEach((s) => retryTakeWords(s.id));

/** Saves corrections made on the combined list, each to its own source's transcript; null when saved, else the reason. */
export async function correctEditWords(parts: ReadonlyArray<WordPart>, changes: WordChange[]): Promise<string | null> {
  for (const part of parts) {
    const mine = changes.filter((c) => c.i >= part.from && c.i < part.from + part.count).map((c) => ({ ...c, i: c.i - part.from }));
    const problem = await correctWords(part.id, mine);
    if (problem) return problem;
  }
  return null;
}

/** The edit's cues, rebuilt when the words, clips, captions or canvas change. */
export function useCues(words: ReadonlyArray<TakeWord>, doc: EditDoc): Cue[] {
  return useMemo(() => buildCues(words, doc.clips, doc.captions, doc.format), [words, doc.clips, doc.captions, doc.format]);
}

type Fixed = { i: number; text: string; original?: string };

/**
 * Saves corrections to the take's transcript; null when saved, else the reason in plain words.
 * With others correcting too, the server merges word by word: a word someone else corrected first
 * keeps theirs and comes back in `skipped`, which is shown too (it is what is stored).
 */
export async function correctWords(recordingId: string, changes: WordChange[]): Promise<string | null> {
  if (!changes.length) return null;
  const r = (await api.patch(`/api/recordings/${recordingId}/transcript/words`, { changes })) as { success?: boolean; message?: string; words?: Fixed[]; skipped?: Fixed[]; rev?: number };
  if (!r.success || !r.words) return plain(r.message, 'Could not save the correction. Check the connection and try again.');
  const e = entry(recordingId);
  const gap = typeof r.rev === 'number' && r.rev > e.rev + 1;
  if (typeof r.rev === 'number') e.rev = Math.max(e.rev, r.rev);
  putWords(recordingId, [...r.words, ...(r.skipped ?? [])]);
  // Someone else corrected in between and that notice has not come yet: read the words again.
  if (gap) fetchWords(recordingId);
  return null;
}

export type SpeakerBody = { id: string; name?: string | null; sameAs?: string | null } | { speakers: SpeakerEntry[] };

/** The speakers of a take as last saved (for undo), or none. */
export function takeSpeakers(recordingId: string): SpeakerEntry[] {
  const l = entry(recordingId).load;
  return l.state === 'ready' ? l.speakers ?? [] : [];
}

/**
 * Names a speaker, merges one into another (`{ id, name }` / `{ id, sameAs }`),
 * or puts a whole list back (`{ speakers }`, undo and redo) on the take's
 * transcript; every screen reading these words shows it at once. A name
 * also reaches the session's other takes labelled from people's own tracks
 * (server services/speakerNamesEverywhere.ts); those open here are read
 * again. The list as saved, else the reason in plain words.
 */
export async function saveSpeakers(recordingId: string, body: SpeakerBody): Promise<SpeakerEntry[] | string> {
  const r = (await api.patch(`/api/recordings/${recordingId}/transcript/speakers`, body)) as { success?: boolean; message?: string; speakers?: SpeakerEntry[]; alsoIn?: number };
  if (!r.success || !Array.isArray(r.speakers)) return plain(r.message, 'Could not save the speaker. Check the connection and try again.');
  const e = entry(recordingId);
  if (e.load.state === 'ready') {
    const words = showSpeakers(e.load.words as TakeWord[], r.speakers);
    publish(recordingId, { ...e.load, words, speakers: r.speakers });
    window.dispatchEvent(new CustomEvent<WordsEventDetail>(WORDS_EVENT, { detail: { recordingId, words } }));
  }
  // The server named the same person in the session's other track-labelled takes: reread any open here.
  if ((r.alsoIn ?? 0) > 0) for (const [id, other] of entries) if (id !== recordingId && other.load.state === 'ready') fetchWords(id);
  return r.speakers;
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
