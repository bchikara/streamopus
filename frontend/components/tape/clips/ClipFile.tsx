'use client';

import { useEffect, useRef, useState } from 'react';
import { Download } from 'lucide-react';
import { api } from '@/lib/api';
import { BTN_SECONDARY } from '../ui';

/** A made clip's file: asks for a short-lived link and saves it under the clip's name. */
export function ClipDownload({ clipId, className = BTN_SECONDARY }: { clipId: string; className?: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const get = async () => {
    setState('busy');
    const r = (await api.get(`/api/clips/${clipId}/download`)) as { success?: boolean; url?: string };
    if (!r.success || !r.url) { setState('failed'); return; }
    setState('idle');
    window.location.assign(r.url);
  };
  return (
    <button type="button" onClick={() => { void get(); }} disabled={state === 'busy'} className={className}>
      <Download size={14} aria-hidden /> {state === 'failed' ? 'Try the download again' : 'Download'}
    </button>
  );
}

export interface WatchedClip { id: string; status: string; startSec: number; endSec: number; renderUpToDate: boolean }

/**
 * While clips are being made, asks every few seconds how they are doing and
 * reports each one that changed, so "Making the clip" turns into the file
 * without a reload.
 */
export function useRenderWatch(renderingIds: string[], onClip: (clip: WatchedClip) => void): void {
  const cb = useRef(onClip);
  cb.current = onClip;
  const ids = renderingIds.join(',');
  useEffect(() => {
    if (!ids) return;
    const timer = window.setInterval(() => {
      ids.split(',').forEach((id) => {
        void api.get(`/api/clips/${id}`).then((r) => {
          const clip = (r as { clip?: WatchedClip }).clip;
          if (clip && clip.status !== 'rendering') cb.current(clip);
        });
      });
    }, 3000);
    return () => window.clearInterval(timer);
  }, [ids]);
}
