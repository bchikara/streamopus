'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { ClipDownload, useRenderWatch } from '../clips/ClipFile';
import { ClipReview, type ClipReviewHandle } from '../clips/ClipReview';
import { BTN_PRIMARY_SM, BTN_SECONDARY } from '../ui';
import type { Moment, SessionTake } from './data';
import { AudiogramFromMoment, AudiogramStart } from './MomentAudiogram';
import { PublishButton } from '../publish/PublishButton';
import { arrange, type MomentFilter, type MomentSort } from '@/lib/clips/moments';
import { MomentBar, MomentChip, MomentReason, useMoments } from '../clips/MomentScoring';

/**
 * Moments Cue found in this session, as a queue you clear (Linear's inbox,
 * not a gallery). Keep sends a moment to be cut; Skip hides it and can be
 * undone. Ranked by Cue's pick, but no score is shown: users don't trust
 * virality numbers (research need 4). The reasons are shown instead, as
 * small plain pills ("laughter", "lively exchange"), like Opus Clip's "why
 * this clip": something a person can check by watching.
 *
 * Preview opens a moment in place: watch it, move its start and end, place
 * the crop, then Keep (clips/ClipReview). Nothing is cut before Keep.
 *
 * Each moment carries a label chip (clips/MomentScoring): from the AI pass
 * when it has run, with its score, reason and hook (a score only ever next to
 * its reason), else from the transcript, marked as such, with no number. The
 * list filters by label and sorts by score or the order things were said.
 */

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black';
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function SessionMoments({ clips, takes, onChange, onAdd }: { clips: Moment[]; takes: SessionTake[]; onChange: (id: string, status: string) => void; onAdd?: (m: Moment) => void }) {
  const [openId, setOpenId] = useState<string | null>(null);
  /** Start and end changed here, and whether a made clip is older than the last change. */
  const [edits, setEdits] = useState<Record<string, { startSec: number; endSec: number; stale: boolean }>>({});
  /** Shapes each made clip can be downloaded in, once a render here has finished. */
  const [files, setFiles] = useState<Record<string, string[]>>({});
  const [made, setMade] = useState<Record<string, number>>({});
  const madeShapes = (c: { formats?: Array<{ aspect: string; made: boolean }> }) => (c.formats ?? []).filter((f) => f.made).map((f) => f.aspect);
  const review = useRef<ClipReviewHandle>(null);
  const takeNo = (id: string) => takes.findIndex((t) => t.id === id) + 1;
  const [filter, setFilter] = useState<MomentFilter>('all');
  const [sort, setSort] = useState<MomentSort>('score');
  const withMoments = useMemo(() => takes.map((t) => t.id).filter((id) => clips.some((c) => c.takeId === id && c.kind !== 'audiogram')), [takes, clips]);
  const scoring = useMoments(withMoments);
  const shown = useMemo(() => arrange(clips, (c) => ({ id: c.id, startSec: c.startSec, score: c.score, takeIndex: takes.findIndex((t) => t.id === c.takeId) }), scoring.moments, filter, sort), [clips, takes, scoring.moments, filter, sort]);
  const keep = async (m: Moment) => {
    // A change made a moment ago must be saved before the clip is cut from it.
    if (openId === m.id && review.current && !(await review.current.flush())) return;
    onChange(m.id, 'rendering');
    setEdits((e) => (e[m.id] ? { ...e, [m.id]: { ...e[m.id], stale: false } } : e));
    const r = await api.post(`/api/clips/${m.id}/render`, {});
    if (!r.success) onChange(m.id, 'error');
  };
  const skip = (m: Moment) => { if (openId === m.id) setOpenId(null); onChange(m.id, 'discarded'); void api.patch(`/api/clips/${m.id}`, { status: 'discarded' }); };
  const undo = (m: Moment) => { onChange(m.id, 'suggested'); void api.patch(`/api/clips/${m.id}`, { status: 'suggested' }); };
  useRenderWatch(clips.filter((c) => c.status === 'rendering').map((c) => c.id), (c) => {
    if (c.formats) setFiles((f) => ({ ...f, [c.id]: madeShapes(c) }));
    onChange(c.id, c.status);
  }, (id, fraction) => setMade((p) => ({ ...p, [id]: fraction })));

  // A new audiogram from a take opens as a draft to set its part and look; one from a moment is already being made.
  const added = (m: Moment) => { onAdd?.(m); if (m.status === 'suggested') setOpenId(m.id); };
  const start = onAdd ? <AudiogramStart takes={takes} onMade={added} /> : null;
  if (clips.length === 0) {
    return <div>{start}<p className="rounded-[16px] bg-[#F6F7F8] p-5 text-[15px] text-[#4A4E55]">No moments yet. Cue looks for them once the transcript is ready.</p></div>;
  }
  const waiting = clips.filter((c) => c.status === 'suggested' && c.kind !== 'audiogram').length;
  return (
    <div>
      {start}
      <div className="mb-3">
        <MomentBar
          ids={clips.map((c) => c.id)} moments={scoring.moments} filter={filter} onFilter={setFilter} sort={sort} onSort={setSort}
          ai={scoring.ai} busy={scoring.busy} note={scoring.note} onScore={() => { void scoring.scoreWithAi(); }}
        />
      </div>
      <p className="mb-3 text-[15px] text-[#4A4E55]">{waiting ? `${waiting} waiting for you. Preview one to watch it and fix where it starts, ends and how it is cropped.` : 'All reviewed.'}</p>
      <ul className="space-y-2">
        {shown.map((m) => {
          const at = edits[m.id] ?? m;
          const open = openId === m.id;
          const stale = m.status === 'ready' && (edits[m.id]?.stale ?? m.outOfDate ?? false);
          const mv = scoring.moments[m.id];
          return (
            <li key={m.id} className={`rounded-[16px] border p-4 ${m.status === 'discarded' ? 'border-[#E3E5E8] opacity-60' : 'border-[#E3E5E8]'}`}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="block font-medium">{m.kind === 'audiogram' && <span className="mr-2 rounded-full bg-[#F6F7F8] px-2 py-0.5 align-middle text-[12px] font-medium text-[#4A4E55] ring-1 ring-[#E3E5E8]">Audiogram</span>}{m.title}</span>
                  {mv?.label && (
                    <span className="mb-1 flex items-center gap-1.5">
                      <MomentChip view={mv} />
                      {mv.source === 'ai' && <span data-testid="moment-score" className="rounded-full bg-[#F6F7F8] px-2 py-0.5 text-[12px] font-semibold tabular-nums">{mv.score}</span>}
                    </span>
                  )}
                  <span className="text-[14px] text-[#6B6F76]">Take {takeNo(m.takeId)} · {clock(at.startSec)} to {clock(at.endSec)} · {Math.round(at.endSec - at.startSec)} sec</span>
                  {m.reasons?.length ? (
                    <span className="mt-1.5 flex flex-wrap gap-1.5" data-testid="moment-reasons">
                      <span className="sr-only">Picked for</span>
                      {m.reasons.slice(0, 4).map((r) => <span key={r} className="rounded-full bg-[#F6F7F8] px-2 py-0.5 text-[12px] font-medium text-[#4A4E55] ring-1 ring-[#E3E5E8]">{r}</span>)}
                    </span>
                  ) : null}
                  <MomentReason view={mv} />
                </div>
                <span className="flex flex-wrap items-center gap-2">
                  {m.status !== 'discarded' && <button type="button" aria-expanded={open} onClick={() => setOpenId(open ? null : m.id)} className={BTN_SECONDARY}>{open ? 'Close preview' : 'Preview'}</button>}
                  {m.status === 'suggested' && <>
                    <button type="button" onClick={() => skip(m)} className={BTN_SECONDARY}>Skip</button>
                    <button type="button" onClick={() => { void keep(m); }} className={BTN_PRIMARY_SM}>{m.kind === 'audiogram' ? 'Make it' : 'Keep'}</button>
                  </>}
                  {onAdd && m.kind !== 'audiogram' && m.status !== 'discarded' && <AudiogramFromMoment moment={m} onMade={added} />}
                  {m.status === 'discarded' && <><span className="text-[14px] text-[#6B6F76]">Skipped</span><button type="button" onClick={() => undo(m)} className={`rounded-full px-3 py-1.5 text-[14px] font-medium underline ${FOCUS}`}>Undo</button></>}
                  {(m.status === 'rendering' || m.status === 'queued') && <span className="text-[14px] text-[#4A4E55]">{m.kind === 'audiogram' ? 'Making it now' : 'Kept, cutting it now'}{made[m.id] !== undefined ? ` (${Math.round(made[m.id] * 100)}%)` : ''}</span>}
                  {m.status === 'ready' && <>
                    <span className="rounded-full bg-[#C7F000] px-3 py-1 text-[13px] font-medium">{m.kind === 'audiogram' ? (stale ? 'Made before your last change' : 'Made') : stale ? 'Cut before your last change' : 'Kept and cut'}</span>
                    {stale && <button type="button" onClick={() => { void keep(m); }} className={BTN_SECONDARY}>{m.kind === 'audiogram' ? 'Make it again' : 'Cut it again'}</button>}
                    <ClipDownload clipId={m.id} shapes={files[m.id] ?? m.files} />
                    <PublishButton source={{ kind: 'clip', id: m.id }} />
                    <Link href={`/dashboard/thumbnail/clip/${m.id}`} data-testid="clip-thumbnail" className={BTN_SECONDARY}>Thumbnail</Link>
                  </>}
                  {m.status === 'error' && <><span className="text-[14px] font-medium text-[#C42A14]">{m.kind === 'audiogram' ? 'Couldn’t make this one' : 'Couldn’t cut this one'}</span><button type="button" onClick={() => { void keep(m); }} className={BTN_SECONDARY}>Try again</button></>}
                </span>
              </div>
              {open && (
                <div className="mt-4 max-w-[640px]">
                  <ClipReview
                    ref={review} clipId={m.id} others={clips.filter((c) => c.takeId === m.takeId).length - 1}
                    onClip={(c) => setEdits((e) => ({ ...e, [c.id]: { startSec: c.startSec, endSec: c.endSec, stale: !c.renderUpToDate } }))}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
