'use client';

import { comingSoonLine } from '@/lib/availability';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import type { SpeakerEntry } from '@/lib/edit/speakers';
import type { TextWord } from '@/lib/edit/text';
import type { SourceFound } from '@/lib/edit/smartTools';
import type { EditSourceRef } from '@/lib/edit/doc';
import { placeRetakes, type SourceRetakes } from '@/lib/edit/retakes';
import type { AiInfo, RefineAnswer, RetakesFetcher, Verdict } from './useRetakes';
import type { CleanupFetcher, CleanupFound } from './useCleanup';
import { MIN_BORING_FLOOR_SEC, MIN_SILENCE_FLOOR_SEC } from './useCleanup';

/**
 * What the editor's transcript panel needs from the server: the take's words
 * (GET /api/recordings/:id/transcript) and, on request, the clean-up
 * suggestions for this edit (GET /api/edits/:id/cleanup).
 */

export type TranscriptLoad =
  | { state: 'loading' }
  /** `fillers`: filler words as [first word, word count] (Clean up's finder); `speakers`: the names and merges chosen (one take only; lib/edit/speakers.ts). */
  | { state: 'ready'; words: TextWord[]; language: string; fillers?: Array<[number, number]>; speakers?: SpeakerEntry[] }
  /** No transcript: `making` when one is on its way. */
  | { state: 'none'; making: boolean }
  | { state: 'failed' };

interface TranscriptReply { success?: boolean; status?: string; transcript?: { language?: string; words?: TextWord[] } | null }
const RECHECK_MS = 20_000;

export function useTranscript(recordingId: string): { load: TranscriptLoad; retry: () => void } {
  const [load, setLoad] = useState<TranscriptLoad>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    let timer: number | undefined;
    const ask = () => {
      void (api.get(`/api/recordings/${recordingId}/transcript`) as Promise<TranscriptReply>).then((r) => {
        if (!alive) return;
        if (!r.success) { setLoad({ state: 'failed' }); return; }
        if (r.transcript?.words) { setLoad({ state: 'ready', words: r.transcript.words, language: r.transcript.language ?? '' }); return; }
        const making = r.status === 'processing' || r.status === 'queued';
        setLoad({ state: 'none', making });
        if (making) timer = window.setTimeout(ask, RECHECK_MS);
      });
    };
    ask();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [recordingId, attempt]);
  // Words corrected elsewhere (the Captions panel, captions/takeWords.ts) show here at once.
  useEffect(() => {
    const onWords = (e: Event) => { const d = (e as CustomEvent<{ recordingId: string; words: TextWord[] }>).detail; if (d.recordingId === recordingId) setLoad((l) => (l.state === 'ready' ? { ...l, words: d.words } : l)); };
    window.addEventListener('cue:transcript-words', onWords);
    return () => window.removeEventListener('cue:transcript-words', onWords);
  }, [recordingId]);
  const retry = useCallback(() => { setLoad({ state: 'loading' }); setAttempt((n) => n + 1); }, []);
  return { load, retry };
}

interface CleanupReply extends Partial<CleanupFound> { success?: boolean; status?: string | number; sources?: Array<SourceFound & { id: string }> }

/** What the server found for the take and for each added source, each in its own seconds; the caller places them (lib/edit/smartTools.ts placeFound). */
export type PlaceFound = (main: SourceFound, added: ReadonlyArray<SourceFound & { id: string }>) => CleanupFound;

/**
 * Asks once for everything the panel's sliders can show: every silence down to the shortest it offers, retakes,
 * long pauses down to the shortest offered, for the take and every added source (`sourceIds`); the panel does the rest.
 * Without `place` only the take's own suggestions are used.
 */
export function useCleanupFetcher(editId: string, sourceIds: ReadonlyArray<string> = [], place?: PlaceFound): CleanupFetcher {
  const ids = sourceIds.join(',');
  return useCallback(async () => {
    const r = (await api.get(`/api/edits/${editId}/cleanup?fillers=1&silences=1&minSilence=${MIN_SILENCE_FLOOR_SEC}&keep=0&retakes=1&boring=1&minBoring=${MIN_BORING_FLOOR_SEC}${ids ? `&sources=${ids}` : ''}`)) as CleanupReply;
    if (r.success && r.status === 'preparing') return 'preparing';
    if (!r.success || !Array.isArray(r.fillers) || !Array.isArray(r.silences)) return null;
    const main: SourceFound = { fillers: r.fillers, silences: r.silences, boring: r.boring ?? [], boringState: r.boringState, fillersSupported: r.fillersSupported, silencesSupported: r.silencesSupported };
    if (place) return place(main, Array.isArray(r.sources) ? r.sources : []);
    return { ...main, boring: main.boring ?? [] };
  }, [editId, ids, place]);
}

interface RetakesReply extends Partial<SourceRetakes> { success?: boolean; sources?: Array<SourceRetakes & { id: string }>; ai?: AiInfo }
interface RefineReply { success?: boolean; code?: string; message?: string; verdicts?: Verdict[] }
export interface PlaceInput { mainId: string; refs: ReadonlyArray<EditSourceRef>; parts: ReadonlyArray<{ id: string; from: number; count: number }>; words: ReadonlyArray<TextWord> }

/**
 * Find retakes and Tighten for this edit (GET /api/edits/:id/retakes, the take and every added source),
 * placed on the source axis and in the combined word list; the AI check through POST .../retakes/refine.
 * `place` is read when the answer arrives, so the newest words and sources are used.
 */
export function useRetakesFetcher(editId: string, sourceIds: ReadonlyArray<string>, place: () => PlaceInput): RetakesFetcher {
  const ids = sourceIds.join(',');
  const latest = useRef(place);
  useEffect(() => { latest.current = place; });
  return useMemo(() => ({
    key: editId,
    load: async () => {
      const r = (await api.get(`/api/edits/${editId}/retakes${ids ? `?sources=${ids}` : ''}`)) as RetakesReply;
      if (!r.success || !Array.isArray(r.retakes) || !Array.isArray(r.dull)) return null;
      const main: SourceRetakes = { retakes: r.retakes, dull: r.dull, levels: r.levels, version: r.version, hasWords: r.hasWords };
      return { ...placeRetakes(main, Array.isArray(r.sources) ? r.sources : [], latest.current()), ai: r.ai ?? { available: false } };
    },
    refine: async (): Promise<RefineAnswer> => {
      const r = (await api.post(`/api/edits/${editId}/retakes/refine`, {})) as RefineReply;
      if (r.success && Array.isArray(r.verdicts)) return { status: 'ok', verdicts: r.verdicts };
      if (r.code === 'ai-unavailable') return { status: 'off', message: r.message ?? comingSoonLine('AI review') };
      return { status: 'failed', message: r.message ?? 'The AI check did not answer this time.' };
    },
  }), [editId, ids]);
}
