'use client';

import { memo, useEffect, useMemo, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { MonitorPlay, PenLine } from 'lucide-react';
import type { AnnotColor, PointerTool } from '@/lib/stage/annotation';
import { decksOf } from '@/lib/stage/presenter';
import type { Scene } from '@/lib/stage/scene';
import { AnnotationLayer } from '@/components/stage/AnnotationLayer';
import { BTN_SECONDARY } from '@/components/tape/ui';
import { useAnnotationSource, useAnnotState, type Annotations } from './useAnnotations';
import { AnnotateSurface } from './AnnotateSurface';
import { AnnotateToolbar } from './AnnotateToolbar';

/**
 * Drawing on the program from the studio (host and producers, Program view):
 * the marks over the picture for everyone, and for the person drawing a
 * Draw button, the tool bar and the input sheet. Also opens the presenter
 * window (Keynote and PowerPoint open the presenter display the same way,
 * next to the audience view). See docs: tracker web-annotation, web-slides.
 */

export const presenterHref = (sessionId: string) => `/studio/${encodeURIComponent(sessionId)}/presenter`;

export function openPresenterWindow(sessionId: string): void {
  window.open(presenterHref(sessionId), `cue-presenter-${sessionId}`, 'popup=yes,width=1280,height=800');
}

export function useAnnotateTools(annot: Annotations) {
  const [tool, setTool] = useState<PointerTool>('pen');
  const [color, setColor] = useState<AnnotColor>('lime');
  return {
    tools: { tool, color, keep: annot.state.keep },
    setTool, setColor,
    setKeep: (on: boolean) => annot.send([{ t: 'keep', on }]),
    clear: () => annot.send([{ t: 'clear' }]),
  };
}

/**
 * Drawing on the program. Holds the marks' source (a store), the tool, the
 * colour and whether this person is drawing; the marks themselves are read
 * only by the overlay and the tool bar, so a stroke does not re-render the
 * studio that calls this.
 */
export function useProgramAnnotate({ socket, sessionId, enabled, canDraw }: { socket: Socket | null; sessionId: string; enabled: boolean; canDraw: boolean }) {
  const source = useAnnotationSource(socket, sessionId, enabled);
  const [tool, setTool] = useState<PointerTool>('pen');
  const [color, setColor] = useState<AnnotColor>('lime');
  const [drawing, setDrawing] = useState(false);
  const on = drawing && enabled && canDraw;
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawing(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on]);
  const may = canDraw && enabled;
  return useMemo(() => ({ source, tool, color, setTool, setColor, drawing: on, setDrawing, canDraw: may, sessionId }), [source, tool, color, on, may, sessionId]);
}

type ProgramAnnotateState = ReturnType<typeof useProgramAnnotate>;

/** Inside the program's 16:9 box: the marks, and the input sheet while drawing. */
export const ProgramAnnotateOverlay = memo(function ProgramAnnotateOverlay({ a }: { a: ProgramAnnotateState }) {
  const state = useAnnotState(a.source.store);
  return (
    <>
      <AnnotationLayer state={state} />
      {a.drawing && <AnnotateSurface tool={a.tool} color={a.color} send={a.source.send} label="Draw on the program" />}
    </>
  );
});

/** The tool bar while drawing; reads the marks only for the Keep switch. */
function LiveToolbar({ a }: { a: ProgramAnnotateState }) {
  const keep = useAnnotState(a.source.store).keep;
  const { send } = a.source;
  return (
    <AnnotateToolbar tools={{ tool: a.tool, color: a.color, keep }} onTool={a.setTool} onColor={a.setColor}
      onKeep={(on) => send([{ t: 'keep', on }])} onClear={() => send([{ t: 'clear' }])} onClose={() => a.setDrawing(false)} />
  );
}

/** Top of the stage: Draw and Presenter view, or the tool bar while drawing. */
export const ProgramAnnotateBar = memo(function ProgramAnnotateBar({ a, scene }: { a: ProgramAnnotateState; scene: Scene | null | undefined }) {
  if (!a.canDraw) return null;
  const hasDeck = decksOf(scene).length > 0;
  if (a.drawing) {
    return (
      <div className="absolute left-1/2 top-3 z-30 -translate-x-1/2">
        <LiveToolbar a={a} />
      </div>
    );
  }
  return (
    <div className="absolute right-3 top-3 z-20 flex gap-1.5">
      <button type="button" onClick={() => a.setDrawing(true)} data-testid="annotate-open" className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}><PenLine size={14} /> Draw</button>
      {hasDeck && <button type="button" onClick={() => openPresenterWindow(a.sessionId)} data-testid="presenter-open" className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}><MonitorPlay size={14} /> Presenter view</button>}
    </div>
  );
});
