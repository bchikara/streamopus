'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { logger } from '@/lib/logger';
import { applyCuts, cutRanges, readAnswer, stepLabel, type AssistAnswer, type AssistProposal } from '@/lib/edit/assist';
import type { TakeChapter } from '@/lib/edit/chapters';
import type { Editor } from '../editor';
import { setAssistPreview } from './preview';

/**
 * "Ask the editor": ask (POST /api/edits/:id/assist), review, apply the
 * chosen proposals, and take them back. Cuts are one ordinary undo step
 * (store.commit), so Cmd+Z undoes them like any cut; a clip is a row of its
 * own (discarded again by "Remove"), and chapters live on the take, so the
 * old list is kept to put back (marks/useMarks.ts). The server is told which
 * proposals were applied (activity log; AI usage counts only then).
 */

export type AskStatus = 'idle' | 'asking' | 'ready' | 'failed';
export interface Applied {
  cuts: number; seconds: number; label: string | null; clipIds: string[]; chapters: number;
  /** The take's chapter list before, when the assistant replaced it. */ oldChapters: TakeChapter[] | null;
  undone: boolean;
}

type Reply = { success?: boolean; message?: string; code?: string } & Record<string, unknown>;

function previewOf(answer: AssistAnswer | null, chosen: ReadonlySet<string>, focus: string | null) {
  if (!answer) return null;
  const picked = answer.proposals.filter((p) => (focus ? p.id === focus : chosen.has(p.id)));
  return { cuts: cutRanges(picked), clips: picked.flatMap((p) => (p.kind === 'clip' ? [{ start: p.start, end: p.end }] : [])), focus };
}

async function makeClips(recordingId: string, clips: AssistProposal[]): Promise<string[]> {
  const ids: string[] = [];
  for (const p of clips) {
    if (p.kind !== 'clip') continue;
    const r = (await api.post('/api/clips/selection', { recordingId, startSec: p.start, endSec: p.end })) as Reply & { clip?: { _id?: string; id?: string } };
    const id = r.clip?._id ?? r.clip?.id;
    if (r.success && id) ids.push(id);
  }
  return ids;
}

export function useAssist(editor: Editor) {
  const [status, setStatus] = useState<AskStatus>('idle');
  const [answer, setAnswer] = useState<AssistAnswer | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [focus, setFocus] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [applied, setApplied] = useState<Applied | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const { editId, store, marks, source } = editor;

  useEffect(() => { setAssistPreview(previewOf(answer, chosen, focus)); }, [answer, chosen, focus]);
  useEffect(() => () => setAssistPreview(null), []);

  const ask = useCallback(async (prompt: string) => {
    const mine = ++asked.current;
    setStatus('asking'); setMessage(null); setAnswer(null); setApplied(null); setFocus(null);
    const r = (await api.post(`/api/edits/${editId}/assist`, { prompt })) as Reply;
    if (mine !== asked.current) return;
    const read = r.success ? readAnswer(r) : null;
    if (!read) { setStatus('failed'); setMessage(typeof r.message === 'string' && r.message !== 'Request failed' ? r.message : 'The assistant could not answer. Try again.'); return; }
    setAnswer(read); setChosen(new Set(read.proposals.map((p) => p.id))); setStatus('ready');
  }, [editId]);

  const toggle = useCallback((id: string) => setChosen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; }), []);
  const skip = useCallback(() => { setAnswer(null); setStatus('idle'); setFocus(null); setMessage(null); }, []);

  const applyChapters = useCallback(async (p: AssistProposal | undefined): Promise<{ n: number; old: TakeChapter[] | null }> => {
    if (!p || p.kind !== 'chapters') return { n: 0, old: null };
    const old = marks.lists.find((l) => l.recordingId === source.recordingId)?.chapters ?? [];
    const ok = await marks.change(source.recordingId, () => ({ ok: true, chapters: p.chapters.map((c) => ({ id: '', start: c.start, title: c.title })) }), `Set ${p.chapters.length} chapters`);
    return ok ? { n: p.chapters.length, old } : { n: 0, old: null };
  }, [marks, source.recordingId]);

  const apply = useCallback(async (ids: ReadonlyArray<string>) => {
    if (!answer || busy) return;
    setBusy(true);
    try {
      const picked = answer.proposals.filter((p) => ids.includes(p.id));
      const cuts = applyCuts(store.base(), picked);
      const label = cuts ? stepLabel(cuts.applied.length) : null;
      if (cuts && label) store.commit(cuts.doc, label);
      const clips = picked.filter((p) => p.kind === 'clip');
      const clipIds = await makeClips(source.recordingId, clips);
      const ch = await applyChapters(picked.find((p) => p.kind === 'chapters'));
      const done = [...(cuts?.applied ?? []), ...(clipIds.length ? clips.slice(0, clipIds.length).map((p) => p.id) : []), ...(ch.n ? picked.filter((p) => p.kind === 'chapters').map((p) => p.id) : [])];
      if (answer.runId && done.length) {
        const r = (await api.post(`/api/edits/${editId}/assist/${answer.runId}/applied`, { ids: done })) as Reply;
        if (!r.success) logger.warn('Assistant: applied suggestions were not logged', { status: r.code });
      }
      setApplied({ cuts: cuts?.applied.length ?? 0, seconds: cuts?.seconds ?? 0, label, clipIds, chapters: ch.n, oldChapters: ch.old, undone: false });
      setAnswer(null); setStatus('idle'); setFocus(null);
      if (!done.length) setMessage('Nothing changed: those parts are already out of the edit.');
    } finally {
      setBusy(false);
    }
  }, [answer, busy, store, source.recordingId, applyChapters, editId]);

  /** Takes back what the last Apply did: the cut step (if it is still the last one), the clips, the chapters. */
  const undoAll = useCallback(async () => {
    if (!applied || applied.undone) return;
    if (applied.label && store.undoLabel === applied.label) store.undo();
    for (const id of applied.clipIds) await api.patch(`/api/clips/${id}`, { status: 'discarded' });
    const old = applied.oldChapters;
    if (old) await marks.change(source.recordingId, () => ({ ok: true, chapters: old }), 'Put the chapters back');
    setApplied({ ...applied, undone: true });
  }, [applied, store, marks, source.recordingId]);

  return { status, answer, chosen, focus, setFocus, message, applied, busy, ask, toggle, skip, apply, undoAll };
}

export type AssistState = ReturnType<typeof useAssist>;
