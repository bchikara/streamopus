'use client';

import { useEffect } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { Layer, Scene } from '@/lib/stage/scene';

/**
 * Next and Previous for a slide deck on air: every click-to-advance
 * slideshow in the program scene (and the scenes inside it). The server
 * keeps the position per session (socket slide:set) and writes it into the
 * scene, so the studio and the stream show the same slide. Page Down and
 * Page Up move the first deck, which is what presentation clickers send
 * (StreamYard and Riverside present PDF slides with the same two buttons).
 */

const decks = (scene: Scene): Layer[] => {
  const all = [scene, ...(scene.nested ?? [])].flatMap((s) => s.layers);
  return all.filter((l) => l.visible && l.type === 'slideshow' && l.props.advance === 'click' && String(l.props.srcs).split('|').filter(Boolean).length > 0);
};

const BTN = 'grid h-8 w-8 place-items-center rounded-full hover:bg-[#F1F2F4] disabled:opacity-30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-black';

export function SlideControls({ scene, onSet }: { scene: Scene; onSet: (layerId: string, index: number) => void }) {
  const list = decks(scene);
  const first = list[0];
  const firstCount = first ? String(first.props.srcs).split('|').filter(Boolean).length : 0;
  const firstAt = first ? Number(first.props.index) || 0 : 0;
  useEffect(() => {
    if (!first) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]')) return;
      const step = e.key === 'PageDown' ? 1 : e.key === 'PageUp' ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      const next = Math.max(0, Math.min(firstCount - 1, firstAt + step));
      if (next !== firstAt) onSet(first.id, next);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [first, firstAt, firstCount, onSet]);
  if (!list.length) return null;
  return (
    <div className="absolute bottom-3 right-3 z-20 flex flex-col gap-1.5">
      {list.map((l) => {
        const count = String(l.props.srcs).split('|').filter(Boolean).length;
        const at = Math.max(0, Math.min(count - 1, Number(l.props.index) || 0));
        return (
          <div key={l.id} role="group" aria-label={`${l.name} slides`} className="flex items-center gap-1 rounded-full border-2 border-black bg-white py-0.5 pl-3 pr-0.5 text-[13px] text-black shadow-[0_3px_0_0_#000]">
            <span className="max-w-[140px] truncate font-semibold">{l.name}</span>
            <button type="button" aria-label="Previous slide" disabled={at <= 0} onClick={() => onSet(l.id, at - 1)} className={BTN}><ChevronLeft size={16} /></button>
            <span className="min-w-[52px] text-center tabular-nums" aria-live="polite">{at + 1} / {count}</span>
            <button type="button" aria-label="Next slide" disabled={at >= count - 1} onClick={() => onSet(l.id, at + 1)} className={BTN}><ChevronRight size={16} /></button>
          </div>
        );
      })}
    </div>
  );
}
