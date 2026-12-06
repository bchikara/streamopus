'use client';

import { useState } from 'react';
import { BTN_DANGER_SM, BTN_SECONDARY, CHIP, LIST_CARD } from '../ui';
import { clock, megabytes, podcastApi, type Episode } from '@/lib/podcast/api';

/**
 * The episodes, newest first, each with its own state in the row (Linear's
 * inline status): Live, Scheduled for a date, Draft, Preparing while the
 * sound is stored, or one calm line saying why it failed with Try again.
 * Delete asks once more in place instead of a dialog.
 */

function when(iso?: string): string {
  return iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '';
}

function StatusChip({ e }: { e: Episode }) {
  if (e.media.state === 'error') return <span className="rounded-full bg-[#FFE9E5] px-2.5 py-0.5 text-[12px] font-medium text-[#C42A14]">Failed</span>;
  if (e.media.state === 'preparing') return <span className={CHIP}>Preparing sound</span>;
  if (e.live) return <span className="rounded-full bg-[#C7F000] px-2.5 py-0.5 text-[12px] font-medium text-black">Live</span>;
  if (e.status === 'scheduled') return <span className={CHIP}>Scheduled {when(e.publishAt)}</span>;
  return <span className={CHIP}>Draft</span>;
}

function Row({ podcastId, e, onEdit, onChanged }: { podcastId: string; e: Episode; onEdit: (e: Episode) => void; onChanged: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [problem, setProblem] = useState('');
  const run = async (p: Promise<{ ok: boolean; message?: string }>) => {
    const r = await p;
    if (r.ok) { setProblem(''); onChanged(); } else setProblem(r.message ?? 'That did not work. Try again.');
  };
  const number = [e.season ? `S${e.season}` : '', e.episode ? `E${e.episode}` : ''].filter(Boolean).join(' ');
  return (
    <li className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center" data-testid="podcast-episode" data-status={e.live ? 'live' : e.media.state === 'ready' ? e.status : e.media.state}>
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2">
          {number && <span className="text-[13px] font-medium tabular-nums text-[#4A4E55]">{number}</span>}
          <span className="truncate text-[16px] font-medium">{e.title}</span>
          <StatusChip e={e} />
        </p>
        <p className="mt-0.5 text-[14px] text-[#4A4E55]">
          {[e.live ? when(e.publishAt) : '', clock(e.media.durationSec), megabytes(e.media.sizeBytes), e.chapters ? `${e.chapters} chapters` : '', e.transcript ? 'transcript' : ''].filter(Boolean).join(' · ')}
        </p>
        {e.media.state === 'error' && <p className="mt-1 text-[14px] text-[#C42A14]">{e.media.error}</p>}
        {problem && <p role="alert" className="mt-1 text-[14px] text-[#C42A14]">{problem}</p>}
      </div>
      <p className="text-[14px] tabular-nums text-[#4A4E55] sm:w-[110px] sm:text-right" data-testid="podcast-episode-downloads">{e.downloads} download{e.downloads === 1 ? '' : 's'}</p>
      <div className="flex shrink-0 gap-2">
        {e.media.state === 'error' && <button type="button" onClick={() => void run(podcastApi.retryEpisode(podcastId, e.id))} className={BTN_SECONDARY}>Try again</button>}
        {confirming
          ? <>
              <span className="self-center text-[13px] text-[#4A4E55]">Leaves the feed now; restore it from the Library Trash for 30 days.</span>
              <button type="button" onClick={() => void run(podcastApi.removeEpisode(podcastId, e.id))} className={BTN_DANGER_SM}>Move to Trash</button>
              <button type="button" onClick={() => setConfirming(false)} className={BTN_SECONDARY}>Keep</button>
            </>
          : <>
              <button type="button" onClick={() => onEdit(e)} className={BTN_SECONDARY} aria-label={`Edit ${e.title}`}>Edit</button>
              <button type="button" onClick={() => setConfirming(true)} className={BTN_SECONDARY} aria-label={`Delete ${e.title}`}>Delete</button>
            </>}
      </div>
    </li>
  );
}

export function EpisodeList({ podcastId, episodes, onEdit, onChanged }: { podcastId: string; episodes: Episode[]; onEdit: (e: Episode) => void; onChanged: () => void }) {
  return (
    <ul className={`mt-3 ${LIST_CARD}`} aria-label="Episodes">
      {episodes.map((e) => <Row key={e.id} podcastId={podcastId} e={e} onEdit={onEdit} onChanged={onChanged} />)}
    </ul>
  );
}
