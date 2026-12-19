'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadSource, type EditSource, type PlacedSource, type SourcePerson } from '@/lib/edit/api';
import { SOURCE_STRIDE, type EditDoc } from '@/lib/edit/doc';
import type { PlayerEngine } from '@/lib/edit/player/engine';
import { logger } from '@/lib/logger';
import type { WordSource } from '../captions/takeWords';

/**
 * The take and every other take or file of the show the edit plays from
 * (doc.sources), with their people and files. Each source the document names
 * is given to the player as it becomes known; one the page does not have yet
 * (a version restored, an undo after a reload) is fetched by itself.
 */

export interface SourceAt { id: string | null; source: EditSource | null; offset: number }
export interface SourceSet {
  main: EditSource;
  added: ReadonlyMap<string, EditSource>;
  /** The source under a moment of the source axis: null id is the edit's own take; `source` is null while an added one loads. */
  at(source: number): SourceAt;
  /** Makes a recording's files known (from the bin, once fetched). */
  use(source: EditSource): void;
  /** Its name, for messages. */
  name(id: string | null): string;
  /** True when the document names a source that is no longer in the show (deleted since): its clips cannot play or export. */
  gone(id: string | null): boolean;
  /** Everyone in any source of the edit, each person once (people are set by person, in every source they are in). */
  people: SourcePerson[];
  /**
   * The take as the export sheet sees the whole edit: everyone once, each with a picture or sound when
   * any source in the edit has one, and sound only when no source has a picture (the server checks the same).
   */
  combined: EditSource;
}

function merged(main: EditSource, inEdit: EditSource[]): EditSource {
  const people = main.people.map((p) => ({ ...p }));
  for (const s of inEdit) {
    for (const p of s.people) {
      const have = people.find((q) => q.id === p.id);
      if (!have) { people.push({ ...p }); continue; }
      have.video = have.video ?? p.video; have.screen = have.screen ?? p.screen; have.audio = have.audio ?? p.audio;
    }
  }
  return { ...main, audioOnly: main.audioOnly && inEdit.every((s) => s.audioOnly), people };
}

const slotOf = (t: number) => Math.floor((t + 0.0005) / SOURCE_STRIDE) * SOURCE_STRIDE;

/** `heard`: what the preview plays of a source (its cleaned voices while sound clean-up is on, sound/useCleanSound.ts). */
export function useSources(editId: string, main: EditSource, first: PlacedSource[], doc: EditDoc, player: PlayerEngine | null, heard: (s: EditSource) => EditSource = (s) => s): SourceSet {
  const [added, setAdded] = useState<ReadonlyMap<string, EditSource>>(() => new Map(first.map((s) => [s.recordingId, s])));
  const asked = useRef(new Set<string>());
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const use = useCallback((s: EditSource) => setAdded((m) => (m.has(s.recordingId) ? m : new Map(m).set(s.recordingId, s))), []);
  const refs = doc.sources;

  // Sources named by the document that this page has not loaded yet.
  useEffect(() => {
    for (const ref of refs ?? []) {
      if (added.has(ref.id) || asked.current.has(ref.id)) continue;
      asked.current.add(ref.id);
      void loadSource(editId, ref.id).then((r) => { if ('source' in r) use(r.source); else { logger.warn('editor: an added source could not be opened', { id: ref.id }); setMissing((m) => new Set(m).add(ref.id)); } });
    }
  }, [refs, added, editId, use]);

  // The player plays every known source at its place.
  useEffect(() => {
    if (!player) return;
    for (const ref of refs ?? []) { const s = added.get(ref.id); if (s) player.addSource(heard(s), ref.at); }
  }, [player, refs, added, heard]);

  return useMemo(() => {
    const byAt = new Map((refs ?? []).map((r) => [r.at, r.id]));
    const people: SourcePerson[] = [...main.people];
    for (const s of added.values()) for (const p of s.people) if (!people.some((q) => q.id === p.id)) people.push(p);
    const inEdit = (refs ?? []).map((r) => added.get(r.id)).filter((s): s is EditSource => Boolean(s));
    return {
      main, added, people, use, combined: inEdit.length ? merged(main, inEdit) : main,
      at: (t: number) => {
        const offset = slotOf(t);
        const id = offset === 0 ? null : byAt.get(offset) ?? null;
        return offset === 0 || !id ? { id: null, source: main, offset: 0 } : { id, source: added.get(id) ?? null, offset };
      },
      name: (id: string | null) => (id === null ? main.title : added.get(id)?.title ?? 'Added file'),
      gone: (id: string | null) => id !== null && missing.has(id),
    };
  }, [main, added, refs, use, missing]);
}

/** The sources whose words make the edit's transcript and captions: the take, then each added source at its place. */
export function useWordSources(main: EditSource, doc: EditDoc): WordSource[] {
  const key = (doc.sources ?? []).map((s) => `${s.id}@${s.at}`).join(',');
  // `key` stands for doc.sources.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => [{ id: main.recordingId, at: 0 }, ...(doc.sources ?? []).map((s) => ({ id: s.id, at: s.at }))], [main.recordingId, key]);
}
