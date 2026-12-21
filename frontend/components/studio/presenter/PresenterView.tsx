'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { ChevronLeft, ChevronRight, PenLine } from 'lucide-react';
import { decksOf, keyStep, maySlide, step, type Deck } from '@/lib/stage/presenter';
import { layerToCanvas } from '@/lib/stage/annotation';
import { AnnotationLayer } from '@/components/stage/AnnotationLayer';
import { BTN_PRIMARY, BTN_SECONDARY, SEGMENT } from '@/components/tape/ui';
import { usePresenterRoom, useDeckNotes } from './usePresenterRoom';
import { useAnnotateTools } from './ProgramAnnotate';
import { AnnotateSurface } from './AnnotateSurface';
import { AnnotateToolbar, toolKey } from './AnnotateToolbar';
import { CanvasOverSlide, NotesEditor, PresenterClock, SlideFrame, SlideGrid } from './PresenterParts';

/**
 * The presenter window, /studio/<id>/presenter (tracker web-slides P2).
 * Modelled on Keynote's and PowerPoint's presenter view: the current slide
 * large, the next one beside it, speaker notes under it, a timer and clock,
 * Previous / Next and a grid to jump. A clicker (Page Down / Page Up) and the
 * arrow keys work here; the pen, highlighter, laser and spotlight draw on the
 * slide and show on the stream. Everything follows the studio's slide state,
 * so the studio, this window and the stream always show the same slide.
 */

function useClicker(enabled: boolean, onStep: (by: 1 | -1) => void, onTool: (k: ReturnType<typeof toolKey>) => void) {
  const live = useRef({ onStep, onTool });
  live.current = { onStep, onTool };
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      const k = toolKey(e);
      if (k) { live.current.onTool(k); return; }
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select, button, [contenteditable="true"]') && e.key !== 'PageDown' && e.key !== 'PageUp') return;
      const by = keyStep(e.key);
      if (!by) return;
      e.preventDefault();
      live.current.onStep(by);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled]);
}

function Waiting({ title, line }: { title: string; line: string }) {
  return (
    <div className="grid min-h-dvh place-items-center bg-white px-6 text-center text-black">
      <div className="max-w-md">
        <h1 className="font-tape-display text-[26px] font-semibold">{title}</h1>
        <p className="mt-2 text-[15px] text-[#4A4E55]">{line}</p>
      </div>
    </div>
  );
}

export function PresenterView({ socket, sessionId, me }: { socket: Socket | null; sessionId: string; me: string }) {
  const room = usePresenterRoom(socket, sessionId);
  const decks = useMemo(() => decksOf(room.state?.scene?.active), [room.state]);
  const [pick, setPick] = useState<string | null>(null);
  const deck: Deck | undefined = decks.find((d) => d.layer.id === pick) ?? decks[0];
  const allowed = maySlide(room.state, me);
  const notes = useDeckNotes(socket, sessionId, allowed && deck ? deck.layer.id : null, deck?.srcs.join('|') ?? '');
  const annot = { state: room.annot, send: room.sendAnnot };
  const tools = useAnnotateTools(annot);
  const [drawing, setDrawing] = useState(false);
  const go = (to: number | null) => { if (deck && to !== null) room.setSlide(deck.layer.id, to); };
  useClicker(Boolean(deck) && allowed, (by) => deck && go(step(deck, by)), (k) => {
    if (!k) return;
    if (k === 'clear') tools.clear();
    else if (k === 'close') setDrawing(false);
    else { tools.setTool(k); setDrawing(true); }
  });
  useEffect(() => { document.title = deck ? `Presenter: slide ${deck.index + 1} of ${deck.srcs.length}` : 'Presenter view'; }, [deck]);

  if (room.status === 'denied') return <Waiting title="You are not on this session" line="Open the join link the host sent you first." />;
  if (room.status === 'connecting' || !room.state) return <Waiting title="Opening the presenter view" line="Connecting to the studio." />;
  if (!allowed) return <Waiting title="Waiting for the host" line="The host or a producer turns on Can advance slides for you in People. This page updates by itself." />;
  if (!deck) return <Waiting title="No slides on air" line="Put a scene with a click-to-advance slideshow on air. Import a PDF in the slideshow's settings." />;

  return <Presenting deck={deck} decks={decks} onPick={setPick} go={go} room={room} notes={notes} tools={tools} drawing={drawing} setDrawing={setDrawing} />;
}

interface PresentingProps {
  deck: Deck;
  decks: Deck[];
  onPick: (layerId: string) => void;
  go: (to: number | null) => void;
  room: ReturnType<typeof usePresenterRoom>;
  notes: ReturnType<typeof useDeckNotes>;
  tools: ReturnType<typeof useAnnotateTools>;
  drawing: boolean;
  setDrawing: (on: boolean) => void;
}

function Presenting({ deck, decks, onPick, go, room, notes, tools, drawing, setDrawing }: PresentingProps) {
  const next = deck.index + 1 < deck.srcs.length ? deck.index + 1 : null;
  return (
    <main className="flex min-h-dvh flex-col gap-4 bg-white p-4 font-tape text-black sm:p-6" data-testid="presenter-view">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <PresenterClock />
        {decks.length > 1 && (
          <div role="group" aria-label="Slide decks" className="flex max-w-full gap-1 overflow-x-auto rounded-full border-[1.5px] border-black p-1 [&>button]:shrink-0 [&>button]:whitespace-nowrap">
            {decks.map((d) => <button key={d.layer.id} type="button" aria-pressed={d.layer.id === deck.layer.id} onClick={() => onPick(d.layer.id)} className={SEGMENT}>{d.layer.name}</button>)}
          </div>
        )}
        <div className="flex items-center gap-2">
          <button type="button" onClick={() => go(step(deck, -1))} disabled={deck.index <= 0} className={BTN_SECONDARY} aria-label="Previous slide"><ChevronLeft size={16} /> Previous</button>
          <span className="min-w-[72px] text-center text-[15px] font-semibold tabular-nums" aria-live="polite" data-testid="presenter-position">{deck.index + 1} / {deck.srcs.length}</span>
          <button type="button" onClick={() => go(step(deck, 1))} disabled={next === null} className={BTN_PRIMARY} aria-label="Next slide">Next <ChevronRight size={16} /></button>
        </div>
      </header>
      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
        <section aria-label="Current slide" className="flex min-w-0 flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            {drawing
              ? <AnnotateToolbar tools={tools.tools} onTool={tools.setTool} onColor={tools.setColor} onKeep={tools.setKeep} onClear={tools.clear} onClose={() => setDrawing(false)} />
              : <button type="button" onClick={() => setDrawing(true)} className={`${BTN_SECONDARY} !py-1.5 !text-[13px]`} data-testid="annotate-open"><PenLine size={14} /> Draw on the slide</button>}
          </div>
          <SlideFrame deck={deck} index={deck.index} label={`Slide ${deck.index + 1}, on air`}>
            <CanvasOverSlide deck={deck}><AnnotationLayer state={room.annot} /></CanvasOverSlide>
            {drawing && <AnnotateSurface tool={tools.tools.tool} color={tools.tools.color} send={room.sendAnnot} toCanvas={(u, v) => layerToCanvas(u, v, deck.rect)} label="Draw on the slide" />}
          </SlideFrame>
        </section>
        <aside className="flex min-h-0 flex-col gap-4">
          <div>
            <p className="mb-1.5 text-[13px] font-semibold">Next</p>
            {next === null ? <p className="rounded-[16px] bg-[#F6F7F8] px-4 py-6 text-center text-[14px] text-[#4A4E55]">This is the last slide.</p> : <SlideFrame deck={deck} index={next} label={`Next: slide ${next + 1}`} />}
          </div>
          <NotesEditor index={deck.index} value={notes.notes[deck.index] ?? ''} onSave={notes.save} />
        </aside>
      </div>
      <details className="rounded-[20px] bg-[#F6F7F8] p-3">
        <summary className="cursor-pointer text-[14px] font-semibold">All slides</summary>
        <div className="mt-3"><SlideGrid deck={deck} onPick={(i) => go(i === deck.index ? null : i)} /></div>
      </details>
    </main>
  );
}
