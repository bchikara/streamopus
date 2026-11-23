'use client';

import type { ReactNode } from 'react';
import type { EditFormat, EditOverlay } from '@/lib/edit/doc';
import { canvasOf } from '@/lib/edit/layout';
import { motionAt, motionCss, motionFrame, type MotionFrame } from '@/lib/edit/overlayMotion';

/**
 * The box one added source is drawn in, moved by its entry or exit animation
 * (lib/edit/overlayMotion.ts). The editor preview (OverlayStage) and the
 * export's layer page (app/export-layer) both draw through it with the same
 * clock, so a frame of an animation is the same in both. The element is
 * always there, animating or not, so a video inside never restarts. No CSS
 * transition or animation runs here: every frame is computed from the clock,
 * so scrubbing, pausing and frame-exact export all land on the same picture.
 */

/** The frame of the overlay's animation at `clock` seconds shown of `total`, or null when it is in place. */
export function frameOf(o: EditOverlay, clock: number, total: number, format: EditFormat): MotionFrame | null {
  if (!o.enter && !o.exit) return null;
  const phase = motionAt(o, clock, total);
  return phase ? motionFrame(phase, o.layer, canvasOf(format)) : null;
}

export function MotionBox({ frame, children }: { frame: MotionFrame | null; children: ReactNode }) {
  return <div data-motion={frame ? 'moving' : undefined} className="absolute inset-0" style={{ ...motionCss(frame), transition: 'none' }}>{children}</div>;
}
