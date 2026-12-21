'use client';

import { memo, useEffect, useRef } from 'react';
import { Hand, MicOff, Pin, PinOff } from 'lucide-react';
import { FOCUS } from '@/components/tape/ui';

/**
 * One person in a large meeting. Zoom/Meet tile pattern: the state lives on
 * the tile (a lime ring while they speak, mic off, their place in the hand
 * queue), never as a room-wide banner. Video tiles stay dark in the light
 * studio (root CLAUDE.md). A tile off the visible page is never mounted, and
 * its video is not received at all (useMeetingMedia).
 */

export interface TileProps {
  id: string;
  name: string;
  stream: MediaStream | null;
  photo?: string | null;
  cameraOn: boolean;
  micOn: boolean;
  speaking: boolean;
  /** Place in the raised-hand queue (1 = first), or null. */
  hand: number | null;
  me: boolean;
  pinned: boolean;
  onPin?: (id: string) => void;
  size: 'stage' | 'grid' | 'strip';
  /** A short note on the tile, e.g. "Not transcribed". */
  note?: string | null;
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
}

function Video({ stream, mirror }: { stream: MediaStream; mirror: boolean }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    el.play().catch(() => undefined);
  }, [stream]);
  return <video ref={ref} autoPlay playsInline muted className={`h-full w-full object-cover ${mirror ? '-scale-x-100' : ''}`} />;
}

export const MeetingTile = memo(function MeetingTile(p: TileProps) {
  const hasVideo = p.cameraOn && p.stream !== null && p.stream.getVideoTracks().length > 0;
  const label = p.me ? `${p.name} (you)` : p.name;
  return (
    <div
      data-testid="meeting-tile" data-person={p.id} data-size={p.size} data-video={hasVideo ? 'on' : 'off'} data-speaking={p.speaking ? 'yes' : 'no'}
      className={`group relative h-full w-full overflow-hidden rounded-[14px] border-2 bg-[#16181C] transition-shadow ${p.speaking ? 'border-[#C7F000] shadow-[0_0_0_3px_#C7F000]' : 'border-black'}`}
    >
      {hasVideo && p.stream ? <Video stream={p.stream} mirror={p.me} /> : (
        <div className="grid h-full w-full place-items-center">
          {p.photo
            // eslint-disable-next-line @next/next/no-img-element -- the account's own photo URL from LiveKit metadata, small and fixed size
            ? <img src={p.photo} alt="" className={`${p.size === 'strip' ? 'h-10 w-10' : 'h-16 w-16'} rounded-full object-cover`} />
            : <span className={`grid place-items-center rounded-full bg-white font-tape-display font-semibold text-black ${p.size === 'strip' ? 'h-10 w-10 text-[14px]' : 'h-16 w-16 text-[22px]'}`}>{initials(p.name)}</span>}
        </div>
      )}
      {p.hand !== null && (
        <span className="absolute left-2 top-2 inline-flex items-center gap-1 rounded-full border-[1.5px] border-black bg-[#C7F000] px-2 py-0.5 text-[12px] font-bold text-black" data-testid="tile-hand">
          <Hand size={12} aria-hidden /> {p.hand}
        </span>
      )}
      {p.onPin && !p.me && (
        <button type="button" onClick={() => p.onPin?.(p.id)} aria-label={p.pinned ? `Unpin ${p.name}` : `Pin ${p.name}`} aria-pressed={p.pinned}
          className={`absolute right-2 top-2 grid h-8 w-8 place-items-center rounded-full border-[1.5px] border-black bg-white text-black opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 ${p.pinned ? 'opacity-100' : ''} ${FOCUS}`}>
          {p.pinned ? <PinOff size={15} aria-hidden /> : <Pin size={15} aria-hidden />}
        </button>
      )}
      {p.note && <span className="absolute bottom-2 right-2 rounded-full bg-black/75 px-2 py-0.5 text-[11px] font-medium text-white">{p.note}</span>}
      <span className={`absolute bottom-2 left-2 inline-flex max-w-[calc(100%-1rem)] items-center gap-1 rounded-full bg-white px-2 py-0.5 font-medium text-black ${p.size === 'strip' ? 'text-[11px]' : 'text-[12px]'}`}>
        <span className="truncate">{label}</span>
        {/* The mic in one spot after the name, a plain line icon while muted (owner 2026-12-20, as VideoTile). */}
        {!p.micOn && <MicOff size={12} className="shrink-0 text-[#4A4E55]" role="img" aria-label="Muted" />}
      </span>
    </div>
  );
});
