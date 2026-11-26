'use client';

import { useState } from 'react';
import { AudioLines, Pause, Play, Repeat, Square } from 'lucide-react';
import { BTN_PRIMARY_SM, BTN_SECONDARY, FOCUS, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import { clock, hasEnded, positionAt, type MediaPlayback } from '@/lib/stage/playback';
import type { ClipRequest } from './clipApi';

/**
 * The loaded clip's controls (vMix's media list transport, StreamYard's video
 * clip bar): play or pause, a scrubber that shows where the stream is, loop,
 * level, and full screen or corner for a video. Every change goes to the
 * server, which moves the stream, the program recording and the room together.
 */

export function ClipProgress({ media, now }: { media: MediaPlayback; now: number }) {
  const d = media.item?.durationMs ?? 0;
  const pos = positionAt(media, now);
  const ended = hasEnded(media, now);
  return (
    <span className="tabular-nums text-[12px] text-[#4A4E55]" data-testid="clip-time">
      {ended ? 'Ended' : clock(pos)}{d > 0 ? ` / ${clock(d)}` : ''}
    </span>
  );
}

/** Shows the stream's position; while dragged it shows the hand's, and sends one seek when let go. */
function Scrubber({ pos, d, disabled, onSeek }: { pos: number; d: number; disabled: boolean; onSeek: (ms: number) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const commit = () => { if (drag !== null) onSeek(drag); setDrag(null); };
  return (
    <input
      type="range" min={0} max={Math.max(1, d)} step={100} value={drag ?? Math.min(pos, Math.max(1, d))} disabled={disabled}
      onChange={(e) => setDrag(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit}
      aria-label="Position in the clip" className="mt-2 w-full accent-black"
    />
  );
}

/** The clip's level; one request when let go. */
function Level({ value, onSet }: { value: number; onSet: (v: number) => void }) {
  const [drag, setDrag] = useState<number | null>(null);
  const commit = () => { if (drag !== null) onSet(drag); setDrag(null); };
  return (
    <input type="range" min={0} max={1} step={0.05} value={drag ?? value} onChange={(e) => setDrag(Number(e.target.value))} onPointerUp={commit} onKeyUp={commit} onBlur={commit} className={`flex-1 accent-black ${FOCUS}`} aria-label="Clip level" />
  );
}

export function ClipTransport({ media, now, send, busy }: { media: MediaPlayback; now: number; send: (r: ClipRequest) => void; busy: boolean }) {
  const item = media.item;
  if (!item) return null;
  const d = item.durationMs;
  const pos = positionAt(media, now);
  const running = media.playing && !hasEnded(media, now);
  return (
    <div className="rounded-[16px] border-[1.5px] border-black bg-white p-3" data-testid="clip-transport">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-[14px] font-medium text-black" title={item.name}>{item.name}</p>
        <ClipProgress media={media} now={now} />
      </div>
      <Scrubber pos={pos} d={d} disabled={d <= 0 || busy} onSeek={(ms) => send({ op: 'seek', ms })} />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" disabled={busy} onClick={() => send({ op: running ? 'pause' : 'play' })} className={BTN_PRIMARY_SM} data-testid="clip-play">
          {running ? <Pause className="h-4 w-4" aria-hidden /> : <Play className="h-4 w-4" aria-hidden />}{running ? 'Pause' : 'Play'}
        </button>
        <button type="button" aria-pressed={media.loop} disabled={busy} onClick={() => send({ op: 'loop', on: !media.loop })} className={`${BTN_SECONDARY} aria-pressed:bg-black aria-pressed:text-white`}>
          <Repeat className="h-4 w-4" aria-hidden />Loop
        </button>
        <button type="button" aria-pressed={media.duck} disabled={busy} onClick={() => send({ op: 'duck', on: !media.duck })} className={`${BTN_SECONDARY} aria-pressed:bg-black aria-pressed:text-white`} title="Lower it while anyone on stage talks" data-testid="clip-duck">
          <AudioLines className="h-4 w-4" aria-hidden />Duck under voices
        </button>
        <button type="button" disabled={busy} onClick={() => send({ op: 'stop' })} className={BTN_SECONDARY} data-testid="clip-stop">
          <Square className="h-3.5 w-3.5" aria-hidden />Take off
        </button>
      </div>
      <label className="mt-3 flex items-center gap-2 text-[12px] text-[#4A4E55]">
        Level
        <Level value={media.volume} onSet={(value) => send({ op: 'volume', value })} />
      </label>
      {item.kind === 'video' && (
        <div role="radiogroup" aria-label="Where the video shows" className={`mt-3 w-fit ${SEGMENTED}`}>
          {(['full', 'corner'] as const).map((mode) => (
            <button key={mode} type="button" role="radio" aria-checked={media.display === mode} onClick={() => send({ op: 'display', mode })} className={SEGMENT}>
              {mode === 'full' ? 'Full screen' : 'Corner'}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
