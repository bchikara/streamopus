'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { ChannelStatus } from '@/lib/edit/player/channel';
import type { PlayerEngine } from '@/lib/edit/player/engine';
import type { SeatRect } from '@/lib/edit/layout';
import { PictureFrame, type PictureLook } from '../picture/PictureFrame';

/**
 * One person (or their shared screen) on the preview canvas. Feedback lives
 * on the tile it is about (FaceTime and Discord put a person's connection
 * state on that person): a quiet spinner on the one tile that is buffering,
 * the person's initial when they have no picture at this moment, one line
 * when their file would not play. Sizes follow the canvas width (cqw), so
 * the tile looks the same at any preview size, like the stage renderer.
 */

export interface TileSeat { id: string; name: string; /** The file drawn in the tile; none for a voice-only person. */ visual?: string; /** The file whose loading state the tile reports. */ watch: string; screen: boolean }

/** True once `on` has lasted `ms`: a seek that settles at once never flashes a spinner. */
function useLasting(on: boolean, ms: number): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!on) { setLasting(false); return; }
    const id = window.setTimeout(() => setLasting(true), ms);
    return () => window.clearTimeout(id);
  }, [on, ms]);
  return on && lasting;
}

const box = (r: SeatRect) => ({ left: `${r.x}%`, top: `${r.y}%`, width: `${r.w}%`, height: `${r.h}%` });

/** A keyed tile's offset (% of the canvas), scale, turn and opacity (lib/edit/tileKeys.ts), and the canvas's height over its width. */
export interface TileMotion { x: number; y: number; s: number; r: number; o: number; aspect: number }

/** The CSS that moves a keyed tile from its layout box: the export lays it the same way (backend services/export/tileMotion.ts). */
const motionStyle = (m: TileMotion) => ({ transform: `translate(${m.x}cqw, ${m.y * m.aspect}cqw) rotate(${m.r}deg) scale(${m.s})`, transition: 'none' });

export function Tile({ seat, rect, status, player, look = null, motion = null }: { seat: TileSeat; rect: SeatRect; status: ChannelStatus | undefined; player: PlayerEngine; /** Colour and framing (picture/look.ts). */ look?: PictureLook | null; motion?: TileMotion | null }) {
  const { visual } = seat;
  const host = useCallback((el: HTMLDivElement | null) => { if (visual) player.attach(visual, el); }, [player, visual]);
  const shown = rect.w > 0 && rect.h > 0;
  const noPicture = !visual || status === 'absent' || status === 'failed';
  const busy = useLasting(status === 'buffering' || status === 'loading', 350);
  return (
    <div data-seat={seat.id} data-status={status ?? 'idle'} className="absolute overflow-hidden bg-[#2B2E33] transition-[left,top,width,height,opacity] duration-200 ease-out motion-reduce:transition-none"
      // A camera whose background is the canvas, and any masked picture, shows the canvas through its tile.
      style={{ ...box(rect), ...((look?.kind === 'camera' && look.picture?.bg?.mode === 'canvas') || look?.picture?.mask ? { background: 'transparent' } : {}), borderRadius: rect.w >= 100 && rect.h >= 100 ? 0 : '1.2cqw', ...(motion ? motionStyle(motion) : {}), opacity: shown ? Math.min(1, Math.max(0, motion?.o ?? 1)) : 0, visibility: shown ? 'visible' : 'hidden', zIndex: rect.z, boxShadow: rect.z ? '0 0.3cqw 1.2cqw rgba(0,0,0,0.45)' : undefined }}>
      <div className="absolute inset-0" style={{ visibility: noPicture ? 'hidden' : 'visible' }}><PictureFrame look={look} hostRef={host} /></div>
      {noPicture && (
        <div className="absolute inset-0 grid place-items-center">
          <span className="grid aspect-square w-[22%] min-w-[28px] place-items-center rounded-full bg-[#C7F000] font-semibold text-[#0B0A0A]" style={{ fontSize: `${Math.max(1.4, rect.w * 0.09)}cqw` }} aria-hidden>{seat.name.charAt(0).toUpperCase()}</span>
        </div>
      )}
      {status === 'failed' && <p role="alert" className="absolute inset-x-0 top-[8%] text-center font-medium text-[#FFB4A8]" style={{ fontSize: 'max(11px, 1.3cqw)' }}>{seat.name}’s file would not play here.</p>}
      {busy && shown && (
        <span role="status" aria-label={`${seat.name} is loading`} className="absolute right-[4%] top-[6%] grid place-items-center rounded-full bg-black/55 p-1.5 text-white">
          <Loader2 size={14} className="animate-spin" aria-hidden />
        </span>
      )}
      <span className="absolute flex items-center font-semibold text-white" style={{ left: '3%', bottom: '5%', gap: '0.4cqw', padding: '0.35cqw 0.8cqw', borderRadius: '0.5cqw', background: 'rgba(11,10,10,0.72)', fontSize: `max(10px, ${Math.max(1, rect.w * 0.028)}cqw)` }}>
        <span style={{ width: '0.3cqw', alignSelf: 'stretch', background: '#C7F000', borderRadius: '0.2cqw' }} />
        {seat.screen ? `${seat.name}’s screen` : seat.name}
      </span>
    </div>
  );
}
