'use client';

import { useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useRenderWatch } from '../clips/ClipFile';
import type { ClipReviewHandle } from '../clips/ClipReview';
import type { Moment } from './data';

/**
 * Keep / Skip / Undo / Preview for a session's moments, one place for every
 * list that shows them (Cue's picks and the clips found by Find clips), so
 * keeping and cutting work the same everywhere. Keep saves an open preview's
 * change first, then asks for the cut; a cut in progress is watched until done.
 */

export interface Edge { startSec: number; endSec: number; stale: boolean }

export function useMomentActions(clips: Moment[], onChange: (id: string, status: string) => void) {
  const [openId, setOpenId] = useState<string | null>(null);
  /** Start and end changed here, and whether a made clip is older than the last change. */
  const [edits, setEdits] = useState<Record<string, Edge>>({});
  /** Shapes each made clip can be downloaded in, once a render here has finished. */
  const [files, setFiles] = useState<Record<string, string[]>>({});
  const [made, setMade] = useState<Record<string, number>>({});
  /** Moments kept here, in the order kept: carried into Drip clips (lib/clips/keepMany.ts). */
  const [kept, setKept] = useState<string[]>([]);
  const review = useRef<ClipReviewHandle>(null);
  const madeShapes = (c: { formats?: Array<{ aspect: string; made: boolean }> }) => (c.formats ?? []).filter((f) => f.made).map((f) => f.aspect);

  const keep = async (m: Moment): Promise<{ ok: boolean; message?: string }> => {
    // A change made a moment ago must be saved before the clip is cut from it.
    if (openId === m.id && review.current && !(await review.current.flush())) return { ok: false };
    onChange(m.id, 'rendering');
    setKept((k) => (k.includes(m.id) ? k : [...k, m.id]));
    setEdits((e) => (e[m.id] ? { ...e, [m.id]: { ...e[m.id], stale: false } } : e));
    const r = await api.post(`/api/clips/${m.id}/render`, {});
    if (!r.success) onChange(m.id, 'error');
    return { ok: Boolean(r.success), message: typeof r.message === 'string' ? r.message : undefined };
  };
  /**
   * Keep several, one after another (each is the same Keep, with its plan and
   * rate checks on the server). The first refusal stops the rest: the server's
   * reason (plan read-only, hourly limit) would refuse them too.
   */
  const keepMany = async (ms: Moment[]): Promise<{ done: number; stopped?: string }> => {
    let done = 0;
    for (const m of ms) {
      const r = await keep(m);
      if (!r.ok) return { done, stopped: r.message || 'Cue could not cut the rest. Try again.' };
      done++;
    }
    return { done };
  };
  const skip = (m: Moment) => { if (openId === m.id) setOpenId(null); onChange(m.id, 'discarded'); void api.patch(`/api/clips/${m.id}`, { status: 'discarded' }); };
  const undo = (m: Moment) => { onChange(m.id, 'suggested'); void api.patch(`/api/clips/${m.id}`, { status: 'suggested' }); };
  const edited = (c: { id: string; startSec: number; endSec: number; renderUpToDate: boolean }) => setEdits((e) => ({ ...e, [c.id]: { startSec: c.startSec, endSec: c.endSec, stale: !c.renderUpToDate } }));
  useRenderWatch(clips.filter((c) => c.status === 'rendering').map((c) => c.id), (c) => {
    if (c.formats) setFiles((f) => ({ ...f, [c.id]: madeShapes(c) }));
    onChange(c.id, c.status);
  }, (id, fraction) => setMade((p) => ({ ...p, [id]: fraction })));

  return { openId, setOpenId, edits, edited, files, made, review, keep, keepMany, kept, skip, undo };
}

export type MomentActions = ReturnType<typeof useMomentActions>;
