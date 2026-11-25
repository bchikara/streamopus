'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { clipLength, isGap, layoutAt, locate, type EditFormat } from '@/lib/edit/doc';
import { canvasOf, seatRects } from '@/lib/edit/layout';
import type { Editor } from '../editor';
import { useEditedTime } from '../usePlayer';
import { seatsOf } from './seats';
import { Tile, type TileMotion } from './Tile';
import type { EditDoc } from '@/lib/edit/doc';
import { tileKeysActive, tileValuesAt } from '@/lib/edit/tileKeys';
import { lookOf } from '../picture/look';
import { Transport } from './Transport';
import { TransitionLayer } from './TransitionLayer';
import { VoiceoverOverlay } from '../voiceover/VoiceoverButton';
import { StillTile } from '../images/StillTile';
import { KenBurnsBoxes } from '../images/KenBurnsBoxes';
import { TwoUp } from '../trim/TwoUp';
import { shotIn, shownLayout } from '@/lib/edit/angles';
import { AngleHosts, AngleViewer } from '../multicam/AngleViewer';

/**
 * The preview: the take as edited, on the chosen canvas, with the transport
 * under it (Descript and Riverside keep the canvas above the timeline with
 * play, time and the canvas shape right below). The canvas is three stacked
 * layers so later work has a place to go without touching the people:
 *   1. people  - tiles laid out by lib/edit/layout.ts from doc.layouts
 *   2. overlay - `overlay` prop: a SceneRenderer / LayerStage drawing
 *                doc.overlays goes here (same percent-of-canvas coordinates)
 *   3. captions - `captions` prop
 */

/** A person's tile keyframes at a source time (lib/edit/tileKeys.ts); null when the tile has none. */
function motionOf(doc: EditDoc, seat: { personId: string; kind: string }, at: number, aspect: number): TileMotion | null {
  if (seat.kind !== 'camera' && seat.kind !== 'screen') return null;
  const keys = doc.people[seat.personId]?.tileKeys?.[seat.kind];
  return tileKeysActive(keys) ? { ...tileValuesAt(keys, at), aspect } : null;
}

/** Largest canvas of the given shape that fits the area. */
function useFit(aspect: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, w: box.w ? Math.max(120, Math.min(box.w, box.h * aspect)) : 0 };
}

export function Preview({ editor, overlay, captions }: { editor: Editor; overlay?: ReactNode; captions?: ReactNode }) {
  const { store, player, playing } = editor;
  const format: EditFormat = store.doc.format;
  const canvas = canvasOf(format);
  const fit = useFit(canvas.w / canvas.h);
  const shell = useRef<HTMLDivElement>(null);
  // Fast enough that a layout change (Follow the speaker cuts just before a word) shows within two frames.
  const t = useEditedTime(player, 30);
  const pos = locate(store.doc, t);
  const at = pos?.source ?? 0;
  // The people of the source playing now: the take's, or an added take's or file's (sources/useSources.ts).
  const here = editor.sources.at(at);
  // Multicam (lib/edit/angles.ts): which camera each person is on now, and a switch's camera alone, full frame.
  const shot = here.source ? shotIn(here.source.people, store.doc, at) : null;
  const shotKey = shot ? `${shot.solo ?? ''}|${[...shot.cams.values()].join(',')}` : '';
  // `shotKey` stands for `shot` (a new object each frame).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const seats = useMemo(() => (here.source ? seatsOf(here.source, store.doc, here.id, shot ?? undefined) : []), [here.source, here.id, store.doc, shotKey]);
  const layout = shownLayout(layoutAt(store.doc, at), shot ?? { cams: new Map() });
  const rects = useMemo(() => seatRects(seats, { kind: layout.kind, focus: layout.focus }, format), [seats, layout.kind, layout.focus, format]);
  // A gap left by Lift shows nothing, as the export draws it (backend services/export/planTimeline.ts).
  const gap = pos ? isGap(pos.clip) : false;

  return (
    <section ref={shell} aria-label="Preview" className="flex min-h-0 min-w-0 flex-1 flex-col bg-[#ECEDEF] [&:fullscreen]:bg-black">
      <div ref={fit.ref} className="grid min-h-0 flex-1 place-items-center overflow-hidden p-3">
        <div data-canvas={format} className="relative overflow-hidden rounded-[10px] bg-[#121316]" style={{ width: fit.w || undefined, aspectRatio: `${canvas.w} / ${canvas.h}`, containerType: 'inline-size' }}>
          <div data-layer="people" className="absolute inset-0 isolate">
            {!gap && here.source?.still && pos && <StillTile still={here.source.still} format={format} look={pos.clip.image} offset={t - pos.from} len={clipLength(pos.clip)} />}
            {!gap && seats.map((seat, i) => <Tile key={seat.id} seat={seat} rect={rects[i]} status={playing.status[seat.watch]} player={player} look={lookOf(store.doc, seat, here.id, at)} motion={motionOf(store.doc, seat, at, canvas.h / canvas.w)} />)}
            <AngleHosts editor={editor} seats={seats} />
            <TransitionLayer editor={editor} />
            {gap && <span data-testid="edit-preview-gap" className="sr-only">A gap: nothing plays here</span>}
            {!gap && seats.length === 0 && !here.source?.still && <p className="absolute inset-0 grid place-items-center text-[13px] text-white/70">{here.source ? 'Everyone is hidden. Show someone in People.' : editor.sources.gone(here.id) ? 'This part comes from a file that is no longer in the show. Delete it or replace it from Media.' : `Opening ${editor.sources.name(here.id)}…`}</p>}
          </div>
          {overlay && <div data-layer="overlay" className="pointer-events-none absolute inset-0">{overlay}</div>}
          {captions && <div data-layer="captions" className="pointer-events-none absolute inset-0">{captions}</div>}
          <KenBurnsBoxes editor={editor} />
          <VoiceoverOverlay />
          <TwoUp editor={editor} />
        </div>
      </div>
      <AngleViewer editor={editor} />
      <Transport editor={editor} shell={shell} />
    </section>
  );
}
