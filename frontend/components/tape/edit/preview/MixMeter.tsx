'use client';

import { useEffect, useRef, useState } from 'react';
import { dbfs, type MeterReading } from '@/lib/edit/loudness';
import { FOCUS } from '@/components/tape/ui';
import type { Editor } from '../editor';

/**
 * The mix meter under the canvas: left and right peak bars with a peak-hold tick, a clip light, and
 * the short-term loudness (LUFS over 3 s) of what is playing.
 *
 * Logic's and Ableton's channel meters: a slim bar that is calm (black) in the normal range, amber near
 * the top and red only at full scale; the clip light latches until clicked, so a single over is never
 * missed; the loudness number sits next to it as Premiere's and Audition's loudness meters show it.
 * Paused, it shows a dash, not a frozen or made-up level. The export brings the whole edit to its
 * loudness target, so the number is for comparing parts, and the title says what the export will do.
 */

const W = 92;
const FLOOR = -60;
const HOLD_MS = 1200;
const x = (db: number) => Math.max(0, Math.min(1, (db - FLOOR) / -FLOOR)) * W;
const colour = (db: number) => (db >= -1 ? '#FF3B1F' : db >= -9 ? '#F2A900' : '#111');

interface Shown { peak: [number, number]; hold: [number, number]; shortTerm: number }

export function MixMeter({ editor }: { editor: Editor }) {
  const { player, playing, store } = editor;
  const [shown, setShown] = useState<Shown | null>(null);
  const [clipped, setClipped] = useState(false);
  const hold = useRef<{ db: [number, number]; at: [number, number] }>({ db: [FLOOR, FLOOR], at: [0, 0] });
  useEffect(() => {
    if (!playing.playing) { setShown(null); return; }
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (now - last < 50) return;
      last = now;
      const r: MeterReading | null = player.readMeter();
      if (!r) { setShown(null); return; }
      const db: [number, number] = [dbfs(r.peak[0]), dbfs(r.peak[1])];
      const h = hold.current;
      for (const c of [0, 1] as const) if (db[c] >= h.db[c] || now - h.at[c] > HOLD_MS) { h.db[c] = db[c]; h.at[c] = now; }
      if (r.clipped) setClipped(true);
      setShown({ peak: db, hold: [h.db[0], h.db[1]], shortTerm: r.shortTerm });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [player, playing.playing]);
  const target = store.doc.audio.loudness;
  const lufs = shown && Number.isFinite(shown.shortTerm) ? `${Math.round(shown.shortTerm)}` : '–';
  const title = `Mix level while playing: peaks (left, right) and loudness over the last 3 s. ${target === 'off' ? 'The export keeps this level.' : `The export brings the whole edit to ${target} LUFS.`}`;
  return (
    <div data-testid="edit-mix-meter" title={title} className="hidden items-center gap-1.5 sm:flex">
      <svg aria-hidden width={W} height={11} className="shrink-0">
        {[0, 1].map((c) => (
          <g key={c} transform={`translate(0 ${c * 6})`}>
            <rect width={W} height={4} rx={2} fill="#EEF0F2" />
            {shown && Number.isFinite(shown.peak[c]) && <rect width={x(shown.peak[c])} height={4} rx={2} fill={colour(shown.peak[c])} />}
            {shown && Number.isFinite(shown.hold[c]) && shown.hold[c] > FLOOR && <rect x={Math.max(0, x(shown.hold[c]) - 1.5)} width={1.5} height={4} fill={colour(shown.hold[c])} />}
          </g>
        ))}
      </svg>
      <button type="button" data-testid="edit-mix-clip" aria-pressed={clipped} onClick={() => setClipped(false)}
        aria-label={clipped ? 'The mix reached full scale. Clear' : 'No clipping'} title={clipped ? 'The mix reached full scale (0 dBFS) since you last cleared this: lower a voice or a sound. Click to clear.' : 'Lights red if the mix reaches full scale'}
        className={`relative h-2.5 w-2.5 shrink-0 rounded-full border border-black before:absolute before:content-[''] before:-inset-[7px] ${clipped ? 'bg-[#FF3B1F]' : 'bg-white'} ${FOCUS}`} />
      <span data-testid="edit-mix-lufs" className="w-[58px] shrink-0 whitespace-nowrap text-[12px] tabular-nums text-[#4A4E55]" aria-live="off">{lufs} LUFS</span>
    </div>
  );
}
