'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Share2 } from 'lucide-react';
import { placeInTake, threadsOf } from '@/lib/review/anchors';
import { useOwnerComments } from '@/lib/review/useOwnerComments';
import { CommentComposer } from '../review/CommentComposer';
import { CommentThreads } from '../review/CommentThreads';
import { ShareDialog } from '../review/ShareDialog';
import { BTN_SECONDARY } from '../ui';
import { ApprovalPanel } from '../approvals/ApprovalPanel';
import { frameUrl, trackUrl, type SessionDetail } from './data';

/**
 * Review of one take in the Library (Frame.io's review: the player with the
 * comment list beside it). The owner writes comments at the player's time,
 * answers reviewers, resolves threads, and makes a review link for the take.
 * Times are seconds of the take. Above the comments, the take's approval
 * (request it from teammates or review link holders; approvers decide here).
 */

type Take = SessionDetail['takes'][number];

function playableOf(take: Take): { id: string; audio: boolean } | null {
  const ready = take.tracks.filter((t) => t.status === 'ready');
  const video = ready.find((t) => t.type === 'video' && t.source !== 'screen') ?? ready.find((t) => t.type === 'video');
  if (video) return { id: video.id, audio: false };
  const audio = ready.find((t) => t.type === 'audio');
  return audio ? { id: audio.id, audio: true } : null;
}

export function TakeReview({ take, focus }: { take: Take; focus: string | null }) {
  const c = useOwnerComments({ take: take.id });
  const media = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  const [sharing, setSharing] = useState(false);
  const [t, setT] = useState(0);
  const playable = playableOf(take);
  const threads = useMemo(() => threadsOf(c.set?.comments ?? [], placeInTake), [c.set]);
  useEffect(() => {
    const el = media.current;
    if (!el) return;
    const on = () => setT(el.currentTime);
    el.addEventListener('timeupdate', on);
    return () => el.removeEventListener('timeupdate', on);
  }, [playable?.id]);
  const now = () => { const el = media.current; if (el && !el.paused) el.pause(); return el?.currentTime ?? t; };
  const seek = (sec: number) => { const el = media.current; if (el) { el.currentTime = sec; setT(sec); } };
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]" data-testid="take-review">
      <div>
        {playable
          ? playable.audio
            ? <audio ref={media} src={trackUrl(playable.id)} controls preload="metadata" className="w-full" data-testid="review-player" />
            : <video ref={media} src={trackUrl(playable.id)} poster={take.poster ? frameUrl(take.poster) : undefined} controls preload="metadata" className="aspect-video w-full rounded-[20px] bg-[#2B2E33]" data-testid="review-player" />
          : <div className="grid aspect-video w-full place-items-center rounded-[20px] bg-[#2B2E33] text-[15px] text-white/70">This take has nothing to play yet.</div>}
        <p className="mt-2 text-[13px] text-[#6B6F76]">Pause where something needs a change and write it in Comments. Reviewers with a link see the same list.</p>
      </div>
      <aside className="space-y-4">
        <ApprovalPanel kind="take" id={take.id} />
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold">Comments</h2>
          <button type="button" data-testid="share-open" onClick={() => setSharing(true)} className={`${BTN_SECONDARY} px-3 py-1.5 text-[13px]`}><Share2 size={13} aria-hidden /> Share for review</button>
        </div>
        <CommentComposer people={c.set?.people ?? []} now={now} placeholder="Comment at the player's time. Type @ to mention." allowInternal onSend={(body, m, opts) => c.post(body, m ?? { at: now() }, opts.internal ? { internal: true } : undefined)} />
        {c.error && <p role="status" className="text-[13px] text-[#C42A14]">{c.error}</p>}
        {!c.set && !c.error && <p className="text-[13px] text-[#6B6F76]">Loading comments…</p>}
        {c.set && <CommentThreads threads={threads} people={c.set.people} canComment actions={c} onSeek={seek} focus={focus} />}
      </aside>
      <ShareDialog open={sharing} onClose={() => setSharing(false)} stream={{ take: take.id }} choices={[{ kind: 'take', id: take.id, label: 'This take' }]} />
    </div>
  );
}
