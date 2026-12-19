'use client';

import { useCallback, useMemo } from 'react';
import { RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { Socket } from 'socket.io-client';
import type { Layer } from '@/lib/stage/scene';
import { ModelView } from '@/components/stage/ModelView';
import { LIVE_LIMITS, modelOf } from '@/lib/stage/liveSources';
import type { View } from '@/lib/stage/modelRenderer';
import { BTN_SECONDARY } from '@/components/tape/ui';
import { useLiveSource } from './useLiveSource';
import { DeskFrame } from './DeskFrame';

/**
 * The presenter's 3D desk (Sketchfab / model-viewer controls): drag the model
 * here to turn it, scroll or pinch to zoom, switch the turntable on or off,
 * reset to the scene's own view. The studio's program and the stream follow
 * this view (the server holds it, ten changes a second at most).
 */

const SMALL = `${BTN_SECONDARY} !px-3 !py-1.5 !text-[13px]`;

export function ModelDesk({ layer, socket, sessionId, onClose }: { layer: Layer; socket: Socket | null; sessionId: string; onClose: () => void }) {
  const m = modelOf(layer.props);
  const { send, state } = useLiveSource(socket, sessionId, layer.id, 100);
  const onView = useCallback((v: View) => send({ kind: 'model', yaw: v.yaw, pitch: v.pitch, zoom: v.zoom }), [send]);
  const interactive = useMemo(() => ({ onView }), [onView]);
  const zoom = (f: number) => send({ kind: 'model', zoom: Math.min(LIVE_LIMITS.zoomMax, Math.max(LIVE_LIMITS.zoomMin, m.zoom * f)) });
  return (
    <DeskFrame title={layer.name} state={state} onClose={onClose} testId="model-desk">
      <div className="aspect-video w-full overflow-hidden rounded-[12px] border-[1.5px] border-black bg-[#111317] [container-type:inline-size]">
        {m.src ? <ModelView layer={layer} edit={false} interactive={interactive} />
          : <p className="grid h-full place-items-center px-4 text-center text-[13px] text-white/85">Add a .glb model to this source in the scene’s Properties.</p>}
      </div>
      <p className="text-[12px] text-[#4A4E55]">Drag to turn, scroll to zoom. Everyone sees your view.</p>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" aria-pressed={m.spin} onClick={() => send({ kind: 'model', spin: !m.spin })} className={`${SMALL} ${m.spin ? '!bg-black !text-white' : ''}`}>Auto-rotate</button>
        <button type="button" aria-label="Zoom out" onClick={() => zoom(1 / 1.25)} className={SMALL}><ZoomOut size={15} /></button>
        <button type="button" aria-label="Zoom in" onClick={() => zoom(1.25)} className={SMALL}><ZoomIn size={15} /></button>
        <button type="button" onClick={() => send({ kind: 'model', reset: true })} className={SMALL}><RotateCcw size={15} aria-hidden="true" /> Reset view</button>
      </div>
    </DeskFrame>
  );
}
