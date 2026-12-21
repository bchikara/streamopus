'use client';

import { useContext } from 'react';
import { RotateCw } from 'lucide-react';
import { StudioActionsContext, StudioStateContext } from '@/contexts/studioStores';
import { FOCUS, TAP } from '@/components/tape/ui';

/**
 * Your own tile while your camera is on but its picture is not there yet, named by the real stage.
 *
 * Pattern from Discord's voice panel ("RTC Connecting" / "No Route": the stage of the connection is
 * named where you look, and it retries on its own) and Zoom's inline "Unable to connect … Retry":
 * the state lives on the affected thing (your tile, the dock's signal), never a modal. A camera that
 * would not start is a different problem and gets its own notice (DeviceNotice, Google Meet's
 * pattern) while the call carries on. Before this the tile said "Camera unavailable" for a video
 * server that could not be reached, and people went looking for a camera fault (owner, 2026-12-20).
 */

/** Read outside a studio too (null there): the tile and the dock's signal never throw for it. */
export function useVideoServer(): { unreachable: boolean; state: string; retry: (() => void) | null } {
  const state = useContext(StudioStateContext);
  const actions = useContext(StudioActionsContext);
  return { unreachable: state?.videoServerUnreachable ?? false, state: state?.connectionState ?? 'connected', retry: actions?.retryConnection ?? null };
}

export function SelfTileStatus() {
  const { unreachable, state, retry } = useVideoServer();
  if (unreachable) {
    return (
      <div className="mt-1 flex flex-col items-center gap-2" role="status">
        <p className="text-sm text-white/80">Can’t reach the video server. Trying again…</p>
        {retry && (
          <button type="button" onClick={retry}
            className={`inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-white bg-white px-3 py-1 text-[13px] font-medium text-black ${TAP} ${FOCUS}`}>
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" /> Try again
          </button>
        )}
      </div>
    );
  }
  return <p className="mt-1 text-sm text-white/70" role="status">{state === 'connected' ? 'Starting your camera…' : 'Connecting to the video server…'}</p>;
}
