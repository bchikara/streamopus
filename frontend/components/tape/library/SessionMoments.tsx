'use client';

import { useCallback, useMemo, useState } from 'react';
import type { Moment, SessionTake } from './data';
import { AudiogramStart } from './MomentAudiogram';
import { arrange, chatLine, whyChips, type MomentFilter, type MomentSort } from '@/lib/clips/moments';
import { groupRuns, type DirectedMoment, type DirectRun } from '@/lib/clips/directView';
import { MomentBar, MomentChip, MomentReason, ScorePill, useMoments } from '../clips/MomentScoring';
import { FindClips } from '../clips/FindClips';
import { ClipRuns } from '../clips/ClipRuns';
import { MomentCard, ReasonPills } from './MomentCard';
import { useMomentActions } from './useMomentActions';
import { MomentBulk } from './MomentBulk';

/**
 * Moments Cue found in this session, as a queue you clear (Linear's inbox,
 * not a gallery). Keep sends a moment to be cut; Skip hides it and can be
 * undone. Users distrust virality numbers that bunch at 80-99 (research
 * need 9), so the score shown is the calibrated clip score (about 50 = a
 * typical suggestion, learned from the workspace's own results once there
 * are enough), always next to the chips that moved it ("strong opening",
 * "back-and-forth", "laughter"), like Opus Clip's "why this clip":
 * something a person can check by watching.
 *
 * Preview opens a moment in place: watch it, move its start and end, place
 * the crop, then Keep (clips/ClipReview). Nothing is cut before Keep.
 *
 * Each moment carries a label chip (clips/MomentScoring): from the AI pass
 * when it has run, with its reason and hook, else from the transcript,
 * marked as such. The list filters by label and sorts by score or the order
 * things were said; a line under the filters says what the scores are based on.
 *
 * Above them, Find clips (Opus Clip ClipAnything, Riverside Magic Clips): ask
 * for moments about something, of a length, how many; each search's clips
 * are their own group (clips/ClipRuns) with the lines that matched, and use
 * the same Keep / Skip / Preview / Publish as the rest.
 *
 * Keep all / Keep top N and Drip the kept clips sit above the list (MomentBulk).
 */

export function SessionMoments({ clips, takes, onChange, onAdd }: { clips: Moment[]; takes: SessionTake[]; onChange: (id: string, status: string) => void; onAdd?: (m: Moment) => void }) {
  const a = useMomentActions(clips, onChange);
  const [runs, setRuns] = useState<DirectRun[]>([]);
  const takeNo = (id: string) => takes.findIndex((t) => t.id === id) + 1;
  const othersOf = (m: Moment) => clips.filter((c) => c.takeId === m.takeId).length - 1;
  const [filter, setFilter] = useState<MomentFilter>('all');
  const [sort, setSort] = useState<MomentSort>('score');
  const picks = useMemo(() => clips.filter((c) => !c.direction), [clips]);
  const groups = useMemo(() => groupRuns(clips, runs), [clips, runs]);
  const withMoments = useMemo(() => takes.map((t) => t.id).filter((id) => picks.some((c) => c.takeId === id && c.kind !== 'audiogram')), [takes, picks]);
  const scoring = useMoments(withMoments);
  const keyOf = useCallback((c: Moment) => ({ id: c.id, startSec: c.startSec, score: c.score, takeIndex: takes.findIndex((t) => t.id === c.takeId) }), [takes]);
  const shown = useMemo(() => arrange(picks, keyOf, scoring.moments, filter, sort), [picks, keyOf, scoring.moments, filter, sort]);
  // Keep top N is always by score, over the moments the filter shows.
  const best = useMemo(() => arrange(picks, keyOf, scoring.moments, filter, 'score'), [picks, keyOf, scoring.moments, filter]);

  // A new audiogram from a take opens as a draft to set its part and look; one from a moment is already being made.
  const added = (m: Moment) => { onAdd?.(m); if (m.status === 'suggested') a.setOpenId(m.id); };
  const found = (run: DirectRun, list: DirectedMoment[]) => {
    setRuns((r) => [run, ...r.filter((x) => x.id !== run.id)]);
    // Oldest first, so each lands on top and the list keeps the server's order.
    [...list].reverse().forEach((m) => onAdd?.(m));
  };
  const playable = takes.filter((t) => t.duration > 0).map((t) => ({ id: t.id, label: `Take ${takeNo(t.id)}${t.name ? `: ${t.name}` : ''}` }));
  const top = (
    <>
      {onAdd && <AudiogramStart takes={takes} onMade={added} />}
      {playable.length > 0 && <FindClips takes={playable} onFound={found} />}
      <ClipRuns groups={groups} a={a} takeNo={takeNo} othersOf={othersOf} onAdd={onAdd ? added : undefined} />
    </>
  );
  if (picks.length === 0) {
    return <div>{top}{!groups.length && <p className="rounded-[16px] bg-[#F6F7F8] p-5 text-[15px] text-[#4A4E55]">No moments yet. Cue looks for them once the transcript is ready.</p>}</div>;
  }
  const waiting = picks.filter((c) => c.status === 'suggested' && c.kind !== 'audiogram').length;
  return (
    <div>
      {top}
      <div className="mb-3">
        <MomentBar
          ids={picks.map((c) => c.id)} moments={scoring.moments} filter={filter} onFilter={setFilter} sort={sort} onSort={setSort}
          ai={scoring.ai} busy={scoring.busy} note={scoring.note} onScore={() => { void scoring.scoreWithAi(); }} basis={scoring.basis}
        />
      </div>
      <MomentBulk sorted={best} all={clips} a={a} />
      <p className="mb-3 text-[15px] text-[#4A4E55]">{waiting ? `${waiting} waiting for you. Preview one to watch it and fix where it starts, ends and how it is cropped.` : 'All reviewed.'}</p>
      <ul className="space-y-2">
        {shown.map((m) => {
          const mv = scoring.moments[m.id];
          const label = (
            <span className="mb-1 flex items-center gap-1.5">
              <ScorePill view={mv} fallback={m.kind === 'audiogram' ? undefined : m.score ?? undefined} />
              {mv?.label && <MomentChip view={mv} />}
            </span>
          );
          return <MomentCard key={m.id} m={m} a={a} takeNo={takeNo(m.takeId)} others={othersOf(m)} onAdd={onAdd ? added : undefined} label={label} why={<><ReasonPills reasons={whyChips(mv, m.reasons)} /><MomentReason view={mv} />{mv?.chat && <p className="mt-1 text-[13px] text-[#4A4E55]" data-testid="moment-chat">{chatLine(mv.chat)}</p>}</>} />;
        })}
      </ul>
    </div>
  );
}
