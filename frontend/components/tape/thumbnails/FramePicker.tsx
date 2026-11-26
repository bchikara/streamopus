'use client';

import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';
import { frameSrc } from '@/lib/thumbnails/api';
import { clock, reasonText, type Candidate, type ThumbKind } from '@/lib/thumbnails/design';
import { BTN_SECONDARY, FOCUS } from '../ui';

/**
 * Pick the frame: the six best frames Cue found, then a scrubber to any
 * moment. YouTube Studio's pattern (three auto stills, then your own), with
 * Riverside/Descript's "scrub to pick a cover" for the moment the auto picks
 * missed. The picks load in place as grey tiles; nothing blocks the designer,
 * which already draws the first pick.
 */

export type PicksState = { status: 'loading' } | { status: 'ready'; list: Candidate[] } | { status: 'failed'; message: string };

interface Props {
  kind: ThumbKind;
  id: string;
  range: { startSec: number; endSec: number } | null;
  picks: PicksState;
  t: number | null;
  onPick: (t: number | null) => void;
  onRetry: () => void;
}

const TILE = 'relative aspect-video overflow-hidden rounded-[12px] bg-[#2B2E33]';

function Picks({ kind, id, picks, t, onPick, onRetry }: Omit<Props, 'range'>) {
  if (picks.status === 'loading') {
    return (
      <ul aria-label="Finding the best frames" aria-busy="true" className="grid grid-cols-3 gap-2">
        {Array.from({ length: 6 }, (_, i) => <li key={i} className={`${TILE} animate-pulse bg-[#E3E5E8]`} />)}
      </ul>
    );
  }
  if (picks.status === 'failed') {
    return (
      <div className="rounded-[16px] bg-[#F6F7F8] p-4 text-[14px] text-[#4A4E55]">
        <p>{picks.message}</p>
        <button type="button" onClick={onRetry} className={`mt-2 ${BTN_SECONDARY}`}>Try again</button>
      </div>
    );
  }
  if (!picks.list.length) return <p className="rounded-[16px] bg-[#F6F7F8] p-4 text-[14px] text-[#4A4E55]">No clear frames found. Use the slider to pick one.</p>;
  return (
    <ul aria-label="Best frames" className="grid grid-cols-3 gap-2">
      {picks.list.map((c, i) => (
        <li key={c.t}>
          <button
            type="button" data-testid="thumb-candidate" aria-pressed={t !== null && Math.abs(t - c.t) < 0.01} onClick={() => onPick(c.t)}
            title={reasonText(c.reasons) || undefined}
            className={`${TILE} block w-full border-2 border-transparent aria-pressed:border-black ${FOCUS}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- a signed-in API picture, not a static asset */}
            <img src={frameSrc(kind, id, c.t)} alt={`Frame ${i + 1} at ${clock(c.t)}`} loading="lazy" className="h-full w-full object-cover" />
            <span className="absolute bottom-1 left-1 rounded-full bg-black/70 px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-white">{clock(c.t)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export function FramePicker({ kind, id, range, picks, t, onPick, onRetry }: Props) {
  const [scrub, setScrub] = useState<number | null>(t);
  useEffect(() => { setScrub(t); }, [t]);
  // The frame follows the slider once it rests, so dragging does not ask for every frame on the way.
  useEffect(() => {
    if (scrub === null || scrub === t) return;
    const timer = window.setTimeout(() => onPick(scrub), 300);
    return () => window.clearTimeout(timer);
  }, [scrub, t, onPick]);

  if (!range) {
    return (
      <p className="flex items-start gap-2 rounded-[16px] bg-[#F6F7F8] p-4 text-[14px] text-[#4A4E55]">
        <ImageOff size={16} className="mt-0.5 shrink-0" aria-hidden /> This one has no picture, so the cover uses your colours and title.
      </p>
    );
  }
  const at = scrub ?? range.startSec;
  return (
    <div className="space-y-3">
      <Picks kind={kind} id={id} picks={picks} t={t} onPick={onPick} onRetry={onRetry} />
      <div>
        <label htmlFor="thumb-scrub" className="flex items-baseline justify-between text-[14px] font-medium">
          <span>Any moment</span><span className="tabular-nums text-[#4A4E55]">{clock(at)}</span>
        </label>
        <input
          id="thumb-scrub" data-testid="thumb-scrub" type="range" min={range.startSec} max={range.endSec} step={0.1} value={at}
          onChange={(e) => setScrub(Number(e.target.value))}
          className="mt-1 w-full accent-black"
        />
      </div>
      <button type="button" aria-pressed={t === null} onClick={() => onPick(t === null ? (picks.status === 'ready' && picks.list[0] ? picks.list[0].t : range.startSec) : null)} className={BTN_SECONDARY}>
        {t === null ? 'Use a frame' : 'No picture, colours only'}
      </button>
    </div>
  );
}
