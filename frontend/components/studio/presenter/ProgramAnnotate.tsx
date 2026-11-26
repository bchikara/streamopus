'use client';

import { useEffect, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { MonitorPlay, PenLine } from 'lucide-react';
import type { AnnotColor, PointerTool } from '@/lib/stage/annotation';
import { decksOf } from '@/lib/stage/presenter';
import type { Scene } from '@/lib/stage/scene';
import { AnnotationLayer } from '@/components/stage/AnnotationLayer';
import { BTN_SECONDARY } from '@/components/tape/ui';
import { useAnnotations, type Annotations } from './useAnnotations';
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

export function useProgramAnnotate({ socket, sessionId, enabled, canDraw }: { socket: Socket | null; sessionId: string; enabled: boolean; canDraw: boolean }) {
  const annot = useAnnotations(socket, sessionId, enabled);
  const tools = useAnnotateTools(annot);
  const [drawing, setDrawing] = useState(false);
  const on = drawing && enabled && canDraw;
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDrawing(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [on]);
  return { annot, tools, drawing: on, setDrawing, canDraw: canDraw && enabled, sessionId };
}

type ProgramAnnotateState = ReturnType<typeof useProgramAnnotate>;

/** Inside the program's 16:9 box: the marks, and the input sheet while drawing. */
export function ProgramAnnotateOverlay({ a }: { a: ProgramAnnotateState }) {
  return (
    <>
      <AnnotationLayer state={a.annot.state} />
      {a.drawing && <AnnotateSurface tool={a.tools.tools.tool} color={a.tools.tools.color} send={a.annot.send} label="Draw on the program" />}
    </>
  );
}

/** Top of the stage: Draw and Presenter view, or the tool bar while drawing. */
export function ProgramAnnotateBar({ a, scene }: { a: ProgramAnnotateState; scene: Scene | null | undefined }) {
  if (!a.canDraw) return null;
  const hasDeck = decksOf(scene).length > 0;
  if (a.drawing) {
    return (
      <div className="absolute left-1/2 top-3 z-30 -translate-x-1/2">
        <AnnotateToolbar tools={a.tools.tools} onTool={a.tools.setTool} onColor={a.tools.setColor} onKeep={a.tools.setKeep} onClear={a.tools.clear} onClose={() => a.setDrawing(false)} />
      </div>
    );
  }
  return (
    <div className="absolute right-3 top-3 z-20 flex gap-1.5">
      <button type="button" onClick={() => a.setDrawing(true)} data-testid="annotate-open" className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}><PenLine size={14} /> Draw</button>
      {hasDeck && <button type="button" onClick={() => openPresenterWindow(a.sessionId)} data-testid="presenter-open" className={`${BTN_SECONDARY} !px-3 !py-1 !text-[13px]`}><MonitorPlay size={14} /> Presenter view</button>}
    </div>
  );
}
