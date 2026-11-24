'use client';

import { useEffect, useState, type RefObject } from 'react';
import { Loader2, Maximize2, Minimize2, Pause, Play } from 'lucide-react';
import { totalLength, type EditFormat } from '@/lib/edit/doc';
import { withFormat } from '@/lib/edit/overlays';
import { timecode } from '@/lib/edit/timeline';
import { FOCUS, SEGMENT, SEGMENTED } from '@/components/tape/ui';
import type { Editor } from '../editor';
import { useEditedTime } from '../usePlayer';
import { MixMeter } from './MixMeter';

/** Play, the time, the mix meter, the canvas shape and fullscreen, under the canvas. */

const FORMATS: Array<{ id: EditFormat; label: string; title: string }> = [
  { id: 'landscape', label: '16:9', title: 'Landscape (YouTube, podcasts)' },
  { id: 'portrait', label: '9:16', title: 'Vertical (TikTok, Reels, Shorts)' },
  { id: 'square', label: '1:1', title: 'Square (feed posts)' },
];
const ICON = `grid h-9 w-9 place-items-center rounded-[10px] text-[#2B2E33] hover:bg-[#F1F2F4] ${FOCUS}`;

function useFullscreen(shell: RefObject<HTMLDivElement | null>) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const sync = () => setOn(document.fullscreenElement === shell.current);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, [shell]);
  const toggle = () => { if (document.fullscreenElement) void document.exitFullscreen(); else void shell.current?.requestFullscreen().catch(() => undefined); };
  return { on, toggle, can: typeof document !== 'undefined' && document.fullscreenEnabled };
}

export function Transport({ editor, shell }: { editor: Editor; shell: RefObject<HTMLDivElement | null> }) {
  const { store, player, playing } = editor;
  const t = useEditedTime(player, 15);
  const total = totalLength(store.doc);
  const full = useFullscreen(shell);
  const speed = playing.playing && playing.rate !== 1 ? `${playing.rate < 0 ? 'Back ' : ''}${Math.abs(playing.rate)}x` : '';
  return (
    <div role="toolbar" aria-label="Playback" className="flex h-12 shrink-0 items-center gap-2 border-t border-[#E3E5E8] bg-white px-3">
      <button type="button" onClick={() => player.toggle()} aria-label={playing.playing ? 'Pause' : 'Play'} title={playing.playing ? 'Pause (Space)' : 'Play (Space)'}
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-full border-2 border-black bg-[#C7F000] text-black ${FOCUS}`}>
        {playing.waiting ? <Loader2 size={16} className="animate-spin" aria-hidden /> : playing.playing ? <Pause size={16} aria-hidden /> : <Play size={16} className="translate-x-[1px]" aria-hidden />}
      </button>
      <p className="whitespace-nowrap text-[13px] tabular-nums text-[#4A4E55]" aria-label={`${timecode(t)} of ${timecode(total)}`}>
        <span data-testid="edit-time" className="font-semibold text-black">{timecode(t, true)}</span> / <span data-testid="edit-total">{timecode(total, true)}</span>
      </p>
      <span role="status" className="w-16 text-[12px] font-medium text-[#4A4E55]">{playing.waiting ? 'Loading…' : speed}</span>
      <MixMeter editor={editor} />
      <div role="radiogroup" aria-label="Canvas shape" className={`${SEGMENTED} ml-auto !p-0.5`}>
        {FORMATS.map((f) => (
          <button key={f.id} type="button" role="radio" aria-checked={store.doc.format === f.id} title={f.title}
            onClick={() => { if (store.doc.format !== f.id) store.commit(withFormat(store.doc, f.id), `Changed the canvas to ${f.label}`); }} className={`${SEGMENT} !px-2.5 !py-1 !text-[13px]`}>{f.label}</button>
        ))}
      </div>
      {full.can && <button type="button" onClick={full.toggle} aria-label={full.on ? 'Leave full screen' : 'Full screen'} title={full.on ? 'Leave full screen' : 'Full screen'} className={ICON}>{full.on ? <Minimize2 size={16} aria-hidden /> : <Maximize2 size={16} aria-hidden />}</button>}
    </div>
  );
}
