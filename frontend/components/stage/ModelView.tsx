'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Layer } from '@/lib/stage/scene';
import { assetUrl } from '@/lib/stage/assets';
import { showNow } from '@/lib/stage/showClock';
import { LIVE_LIMITS, modelOf, wrapDeg, yawAt } from '@/lib/stage/liveSources';
import { mountModel, type ModelHandle, type View } from '@/lib/stage/modelRenderer';
import { logger } from '@/lib/logger';

/**
 * The 3D source (tracker live-presentation-misc). Sketchfab and Google's
 * model-viewer pattern: drag to orbit, wheel or pinch to zoom, an optional
 * turntable that picks up from wherever the presenter let go. Follow the
 * presenter (Figma spotlight): only the presenter's own copy in the studio is
 * `interactive`; every other renderer, the stream included, glides to the
 * view the server holds, the turntable computed from server time. Small boxes
 * (scene thumbnails) draw an icon instead of a 3D view, so a studio never runs
 * out of graphics contexts. Nothing but the model is drawn on air: loading and
 * a file that cannot be read say so only in the studio.
 */

/** A cube outline for thumbnails; drawn here, not from the icon set, so the stage renderer stays free of UI packages. */
function CubeMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" style={{ width: '40%', height: '40%' }}>
      <path d="M12 2.5 20.5 7v10L12 21.5 3.5 17V7z" /><path d="M3.5 7 12 11.5 20.5 7M12 11.5v10" />
    </svg>
  );
}

type State = 'empty' | 'small' | 'loading' | 'ready' | 'error';
const MIN_PX = 160;

interface Props {
  layer: Layer;
  edit: boolean;
  /** The presenter's own copy: drag and zoom it, each change handed to `onView`. */
  interactive?: { onView: (v: View) => void };
}

/** Pointer drag and wheel zoom on `el`, changing `view` in place; `held` is true while a hand is on it and a moment after. */
function useSteer(el: React.RefObject<HTMLDivElement | null>, view: React.RefObject<View>, held: React.RefObject<number>, onView?: (v: View) => void) {
  useEffect(() => {
    const node = el.current;
    if (!node || !onView) return;
    let drag: { x: number; y: number } | null = null;
    const hold = () => { held.current = performance.now() + 800; };
    const down = (e: PointerEvent) => { drag = { x: e.clientX, y: e.clientY }; node.setPointerCapture(e.pointerId); hold(); };
    const move = (e: PointerEvent) => {
      if (!drag) return;
      const v = view.current;
      v.yaw = wrapDeg(v.yaw - (e.clientX - drag.x) * 0.5);
      v.pitch = Math.max(-LIVE_LIMITS.pitchMax, Math.min(LIVE_LIMITS.pitchMax, v.pitch + (e.clientY - drag.y) * 0.4));
      drag = { x: e.clientX, y: e.clientY };
      hold();
      onView({ ...v });
    };
    const up = () => { drag = null; hold(); };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = view.current;
      v.zoom = Math.max(LIVE_LIMITS.zoomMin, Math.min(LIVE_LIMITS.zoomMax, v.zoom * Math.exp(-e.deltaY * 0.0015)));
      hold();
      onView({ ...v });
    };
    node.addEventListener('pointerdown', down);
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerup', up);
    node.addEventListener('pointercancel', up);
    node.addEventListener('wheel', wheel, { passive: false });
    return () => {
      node.removeEventListener('pointerdown', down); node.removeEventListener('pointermove', move);
      node.removeEventListener('pointerup', up); node.removeEventListener('pointercancel', up); node.removeEventListener('wheel', wheel);
    };
  }, [el, view, held, onView]);
}

export function ModelView({ layer, edit, interactive }: Props) {
  const m = modelOf(layer.props);
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>(m.src ? 'loading' : 'empty');
  const [big, setBig] = useState(false);
  // What the server holds, read each frame (the turntable moves with server time).
  const props = useRef(layer.props);
  props.current = layer.props;
  const local = useRef<View>({ yaw: m.yaw, pitch: m.pitch, zoom: m.zoom });
  const held = useRef(0);
  const steering = Boolean(interactive);
  const onViewRef = useRef(interactive?.onView);
  onViewRef.current = interactive?.onView;
  const send = useCallback((v: View) => onViewRef.current?.(v), []);
  useSteer(host, local, held, steering ? send : undefined);

  useEffect(() => {
    const node = host.current;
    if (!node) return;
    const ro = new ResizeObserver(() => setBig(node.clientWidth >= MIN_PX));
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const node = host.current;
    if (!m.src) { setState('empty'); return; }
    if (!node || !big) { setState('small'); return; }
    let handle: ModelHandle | null = null;
    let gone = false;
    const target = (): View => {
      if (steering && performance.now() < held.current) return local.current;
      const live = modelOf(props.current);
      const view = { yaw: yawAt(live, showNow(props.current, Date.now())), pitch: live.pitch, zoom: live.zoom };
      if (steering) local.current = { ...view };
      return view;
    };
    setState('loading');
    mountModel(node, assetUrl(m.src), target).then((h) => {
      if (gone) { h.dispose(); return; }
      handle = h;
      setState('ready');
    }).catch((e: unknown) => {
      logger.warn('3D model not loaded', { error: e instanceof Error ? e.message : String(e) });
      if (!gone) setState('error');
    });
    const ro = new ResizeObserver(() => handle?.resize());
    ro.observe(node);
    return () => { gone = true; ro.disconnect(); handle?.dispose(); };
  }, [m.src, big, steering]);

  const spinYaw = Math.round(m.yaw);
  return (
    <div
      ref={host}
      data-model-view
      data-state={state}
      data-yaw={spinYaw}
      data-pitch={Math.round(m.pitch)}
      data-zoom={m.zoom.toFixed(2)}
      data-spin={m.spin ? 'on' : 'off'}
      className={`relative h-full w-full overflow-hidden ${steering ? 'cursor-grab touch-none active:cursor-grabbing' : ''}`}
      style={{ background: String(layer.props.background ?? 'transparent'), borderRadius: '0.8cqw' }}
    >
      {state === 'small' && <div className="grid h-full w-full place-items-center text-white/80"><CubeMark /></div>}
      {(edit || steering) && state !== 'ready' && state !== 'small' && (
        <p className="absolute inset-0 grid place-items-center px-3 text-center text-[13px] text-white/85">
          {state === 'empty' ? 'Add a .glb model in Properties.' : state === 'loading' ? 'Loading the model…' : 'This model could not be loaded. Try exporting it again as .glb.'}
        </p>
      )}
    </div>
  );
}
