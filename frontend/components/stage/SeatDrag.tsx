'use client';

import { useState, type ReactNode } from 'react';

/**
 * Seats on the stage, StreamYard and Restream pattern: drag one person's feed
 * onto another to swap where they sit, right on the picture, no dialog. A
 * click picks the person so their framing (Fill or Fit, focus) can be set,
 * like Riverside's per-speaker crop. Only the studio preview passes controls;
 * the stream itself renders the same tiles without them.
 */

export interface SeatControls {
  selected: string | null;
  onSelect: (key: string) => void;
  onSwap: (a: string, b: string) => void;
  accent: string;
}

const MIME = 'application/x-cue-seat';

export function SeatDrag({ seat, controls, children }: { seat: string; controls?: SeatControls; children: ReactNode }) {
  const [over, setOver] = useState(false);
  if (!controls) return <>{children}</>;
  const picked = controls.selected === seat;
  const ring = over ? `inset 0 0 0 0.35cqw ${controls.accent}` : picked ? 'inset 0 0 0 0.2cqw #ffffff' : undefined;
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Drag onto another person to swap seats, or click to frame"
      aria-pressed={picked}
      draggable
      onDragStart={(e) => { e.dataTransfer.setData(MIME, seat); e.dataTransfer.effectAllowed = 'move'; }}
      onDragOver={(e) => { if (e.dataTransfer.types.includes(MIME)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const from = e.dataTransfer.getData(MIME); if (from && from !== seat) controls.onSwap(from, seat); }}
      onClick={() => controls.onSelect(seat)}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); controls.onSelect(seat); } }}
      className="relative h-full w-full cursor-grab active:cursor-grabbing focus-visible:outline-none"
    >
      {children}
      {ring && <span className="pointer-events-none absolute inset-0" style={{ boxShadow: ring }} />}
    </div>
  );
}
