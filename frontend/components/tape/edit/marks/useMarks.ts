'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import type { Pin } from '@/lib/edit/api';
import type { ListChange, ChapterList, TakeChapter } from '@/lib/edit/chapters';
import type { EditDoc } from '@/lib/edit/doc';
import { markersOf, type StudioMark } from '@/lib/edit/markers';
import type { EditStore } from '../useEditDoc';

/**
 * The moments marked in the studio and the chapters of every take the edit
 * plays from. Chapters live on the take (lib/edit/chapters.ts says why), so a
 * change made here is saved to that take at once through the same REST call
 * the Library uses (PUT /api/recordings/:id/chapters) and is not part of the
 * edit's undo; the notice says where it went.
 */

type Reply<T> = { success?: boolean; message?: string } & Partial<T>;
type ChaptersReply = Reply<{ chapters: Array<{ id: string; start: number; title: string }> }>;

export interface Marks {
  studio: StudioMark[];
  lists: ChapterList[];
  /** Applies a change to one take's chapter list and saves it; false when refused or not saved (the reason is said). */
  change: (recordingId: string, make: (list: TakeChapter[]) => ListChange, label: string) => Promise<boolean>;
  /**
   * Cue's draft for a take again, from its transcript and the moments marked with K (POST .../chapters/generate,
   * the Library's "Make again"). 'edited' when the list was changed by hand and `replace` was not set.
   */
  redraft: (recordingId: string, replace: boolean) => Promise<'ok' | 'edited' | 'failed'>;
}

const toList = (r: ChaptersReply): TakeChapter[] => (r.chapters ?? []).map((c) => ({ id: c.id, start: c.start, title: c.title }));

export function useMarks(mainId: string, doc: EditDoc, store: EditStore): { marks: Marks; pins: Pin[] } {
  const [studio, setStudio] = useState<StudioMark[]>([]);
  const [lists, setLists] = useState<ChapterList[]>([]);
  const listsRef = useRef(lists);
  listsRef.current = lists;
  // The takes the edit plays from, with where each sits on the source axis.
  const takes = useMemo(() => [{ id: mainId, at: 0 }, ...(doc.sources ?? []).map((s) => ({ id: s.id, at: s.at }))], [mainId, doc.sources]);
  const takesKey = takes.map((t) => `${t.id}@${t.at}`).join('|');

  useEffect(() => {
    let alive = true;
    void (api.get(`/api/recordings/${mainId}/markers`) as Promise<Reply<{ markers: StudioMark[] }>>).then((r) => {
      if (alive) setStudio((r.markers ?? []).map((m) => ({ id: m.id, at: m.at, ...(m.label ? { label: m.label } : {}) })));
    });
    return () => { alive = false; };
  }, [mainId]);

  useEffect(() => {
    let alive = true;
    void Promise.all(takes.map(async (t) => ({ recordingId: t.id, at: t.at, chapters: toList((await api.get(`/api/recordings/${t.id}/chapters`)) as ChaptersReply) })))
      .then((all) => { if (alive) setLists(all); });
    return () => { alive = false; };
    // takesKey names exactly the takes and their places.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takesKey]);

  const { say } = store;
  const change = useCallback(async (recordingId: string, make: (list: TakeChapter[]) => ListChange, label: string) => {
    const list = listsRef.current.find((l) => l.recordingId === recordingId);
    if (!list) { say('That part of the edit has no chapter list yet. Try again in a moment.'); return false; }
    const made = make(list.chapters);
    if (!made.ok) { say(made.message); return false; }
    const put = (chapters: TakeChapter[]) => setLists((all) => all.map((l) => (l.recordingId === recordingId ? { ...l, chapters } : l)));
    put(made.chapters);
    const r = (await api.put(`/api/recordings/${recordingId}/chapters`, { chapters: made.chapters.map((c) => ({ ...(c.id ? { id: c.id } : {}), start: c.start, title: c.title })) })) as ChaptersReply;
    if (!r.success) {
      put(list.chapters);
      say(r.message || 'That chapter change was not saved. Try again.');
      return false;
    }
    put(toList(r));
    say(made.note ?? `${label}. Saved to the take's chapters.`);
    return true;
  }, [say]);

  const redraft = useCallback(async (recordingId: string, replace: boolean): Promise<'ok' | 'edited' | 'failed'> => {
    const r = (await api.post(`/api/recordings/${recordingId}/chapters/generate`, { replace })) as ChaptersReply & { code?: string };
    if (r.success) {
      const chapters = toList(r);
      setLists((all) => all.map((l) => (l.recordingId === recordingId ? { ...l, chapters } : l)));
      say(chapters.length ? `Cue drafted ${chapters.length} chapters from the transcript and your marks.` : 'Cue found no clear change of topic in this take.');
      return 'ok';
    }
    if (r.code === 'edited') return 'edited';
    say(r.message || 'Could not make the chapters. Try again.');
    return 'failed';
  }, [say]);

  const pins = useMemo<Pin[]>(() => [
    ...markersOf(doc, studio).map((m) => ({ id: `m-${m.id}`, at: m.at, label: m.label, kind: 'marker' as const })),
    ...lists.flatMap((l) => l.chapters.map((c) => ({ id: `c-${l.recordingId}-${c.id}`, at: l.at + c.start, label: c.title, kind: 'chapter' as const }))),
  ].sort((a, b) => a.at - b.at), [doc, studio, lists]);

  const marks = useMemo(() => ({ studio, lists, change, redraft }), [studio, lists, change, redraft]);
  return { marks, pins };
}
