'use client';

import { useEffect, useState } from 'react';
import { COLORS, LASER_FADE_MS, laserTrail, pathOf, type AnnotState, type LaserPoint } from '@/lib/stage/annotation';
import { useReducedMotion } from 'framer-motion';

/**
 * Marks drawn on the program (tracker web-annotation), over the scene in the
 * studio preview, the presenter window and the stream renderer. Pattern from
 * Zoom's annotate and PowerPoint's / Google Slides' laser pointer: pen and
 * highlighter stay until cleared or the slide changes, the laser leaves a
 * short fading trail, the spotlight dims everything but a circle.
 *
 * Sizes are container units of this overlay, so a mark is the same share of
 * the picture at 1920x1080 and in a small preview. The studio with reduced
 * motion on shows the laser as a still dot; the stream (`output`) always
 * draws the trail, like every other animation on air.
 */

const VIEW = 1000;
const WIDTH = { pen: '0.32cqw', highlighter: '1.6cqw' } as const;

/** The clock the trail fades by: ticks every frame while a laser point is still visible, then stops. */
function useLaserClock(points: LaserPoint[], run: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!points.length) return;
    if (!run) {
      // No animation: one update when the newest point would have faded, so the still dot goes away.
      const t = window.setTimeout(() => setNow(Date.now()), LASER_FADE_MS + 20);
      setNow(Date.now());
      return () => window.clearTimeout(t);
    }
    let id = 0;
    const tick = () => {
      const t = Date.now();
      setNow(t);
      if (laserTrail(points, t).length) id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [points, run]);
  return now;
}

function Laser({ state, still }: { state: AnnotState; still: boolean }) {
  const now = useLaserClock(state.laser, !still);
  // Reduced motion: the newest point only, still, until it would have faded.
  const trail = laserTrail(state.laser, now);
  const dots = still ? trail.slice(-1).map((p) => ({ ...p, alpha: 1 })) : trail;
  return (
    <>
      {dots.map((p, i) => (
        <span key={`${p.at}-${i}`} className="absolute rounded-full" style={{
          left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: '1.1cqw', height: '1.1cqw', transform: 'translate(-50%, -50%)',
          background: COLORS.red, opacity: p.alpha, boxShadow: `0 0 0.9cqw ${COLORS.red}`,
        }} />
      ))}
    </>
  );
}

export function AnnotationLayer({ state, output = false }: { state: AnnotState; output?: boolean }) {
  const reduced = Boolean(useReducedMotion());
  const { spot } = state;
  if (!state.strokes.length && !spot && !state.laser.length) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 z-10" style={{ containerType: 'size' }} data-testid="annotation-layer">
      {spot && (
        <div className="absolute inset-0" data-testid="annotation-spotlight" style={{
          background: `radial-gradient(circle at ${spot.x * 100}% ${spot.y * 100}%, transparent ${spot.r * 100}cqw, rgba(0,0,0,0.7) calc(${spot.r * 100}cqw + 2px))`,
        }} />
      )}
      <svg className="absolute inset-0 h-full w-full" viewBox={`0 0 ${VIEW} ${VIEW}`} preserveAspectRatio="none">
        {state.strokes.map((s) => (
          <path key={s.id} d={pathOf(s.pts, VIEW, VIEW)} fill="none" stroke={COLORS[s.color]} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"
            style={{ strokeWidth: WIDTH[s.tool], opacity: s.tool === 'highlighter' ? 0.4 : 1, mixBlendMode: s.tool === 'highlighter' ? 'multiply' : undefined }} />
        ))}
      </svg>
      <Laser state={state} still={reduced && !output} />
    </div>
  );
}
