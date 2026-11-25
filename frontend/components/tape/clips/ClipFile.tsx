'use client';

import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { api } from '@/lib/api';
import { BTN_SECONDARY } from '../ui';

/**
 * A made clip's files: asks for a short-lived link and saves it under the
 * clip's name. One button per shape when it was made in several (Opus Clip
 * and Riverside Magic Clips download each format on its own).
 */
export function ClipDownload({ clipId, shapes = [], className = BTN_SECONDARY }: { clipId: string; shapes?: string[]; className?: string }) {
  const [state, setState] = useState<{ busy: string | null; failed: string | null }>({ busy: null, failed: null });
  const get = async (shape: string) => {
    setState({ busy: shape, failed: null });
    const query = shape ? `?aspect=${encodeURIComponent(shape)}` : '';
    const r = (await api.get(`/api/clips/${clipId}/download${query}`)) as { success?: boolean; url?: string };
    if (!r.success || !r.url) { setState({ busy: null, failed: shape }); return; }
    setState({ busy: null, failed: null });
    window.location.assign(r.url);
  };
  const each = shapes.length > 1 ? shapes : [''];
  return (
    <>
      {each.map((shape) => (
        <button key={shape || 'main'} type="button" data-shape={shape || undefined} onClick={() => { void get(shape); }} disabled={state.busy !== null} className={className}>
          <Download size={14} aria-hidden /> {state.failed === shape ? 'Try the download again' : shape ? `Download ${shape}` : 'Download'}
        </button>
      ))}
      <span role="status" className="sr-only">{state.failed !== null ? 'The download did not start. Try again.' : ''}</span>
    </>
  );
}

export interface WatchedClip { id: string; status: string; startSec: number; endSec: number; renderUpToDate: boolean; formats?: Array<{ aspect: string; made: boolean }>; renderProgress?: number | null }

/**
 * While clips are being made, asks every few seconds how they are doing and
 * reports each one that changed, so "Making the clip" turns into the file
 * without a reload. `onProgress` hears how far each one is (a long clip takes
 * minutes per shape).
 */
export function useRenderWatch(renderingIds: string[], onClip: (clip: WatchedClip) => void, onProgress?: (id: string, fraction: number) => void): void {
  const cb = useRef(onClip);
  cb.current = onClip;
  const progress = useRef(onProgress);
  progress.current = onProgress;
  const ids = renderingIds.join(',');
  useEffect(() => {
    if (!ids) return;
    const timer = window.setInterval(() => {
      ids.split(',').forEach((id) => {
        void api.get(`/api/clips/${id}`).then((r) => {
          const clip = (r as { clip?: WatchedClip }).clip;
          if (clip && clip.status !== 'rendering') cb.current(clip);
          else if (clip && typeof clip.renderProgress === 'number') progress.current?.(id, clip.renderProgress);
        });
      });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [ids]);
}
