'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { loadCandidates, loadInfo, renderPreview, type Preview } from '@/lib/thumbnails/api';
import { startDesign, type Design, type ThumbInfo, type ThumbKind } from '@/lib/thumbnails/design';
import type { PicksState } from './FramePicker';
import { failureOfStatus, type LoadError } from '@/lib/net/loadError';

/**
 * The designer's state: what it is for, the six picks, the design and its
 * live preview. The preview is drawn by the server (the same drawing as the
 * file), a beat after the last change; a newer change cancels the older
 * request so the picture never jumps back.
 */

export type InfoState = { status: 'loading' } | { status: 'ready'; info: ThumbInfo } | { status: 'missing' } | { status: 'failed'; error: LoadError };
export type PreviewState = { status: 'idle' | 'drawing' } | { status: 'ready'; preview: Preview } | { status: 'failed'; message: string };

const PREVIEW_DELAY_MS = 350;

function usePicks(kind: ThumbKind, id: string, info: ThumbInfo | null) {
  const [picks, setPicks] = useState<PicksState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const hasSource = Boolean(info?.source);
  useEffect(() => {
    if (!hasSource) return;
    let live = true;
    setPicks({ status: 'loading' });
    void loadCandidates(kind, id).then((r) => {
      if (!live) return;
      setPicks(r.ok ? { status: 'ready', list: r.value } : { status: 'failed', message: r.status === 0 ? r.message : 'Cue could not look through the video just now.' });
    });
    return () => { live = false; };
  }, [kind, id, hasSource, attempt]);
  return { picks, retry: () => setAttempt((a) => a + 1) };
}

function usePreview(kind: ThumbKind, id: string, design: Design | null): PreviewState {
  const [state, setState] = useState<PreviewState>({ status: 'idle' });
  const lastUrl = useRef<string | null>(null);
  useEffect(() => {
    if (!design) return;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      setState((s) => (s.status === 'ready' ? s : { status: 'drawing' }));
      void renderPreview(kind, id, design, ctrl.signal).then((r) => {
        if (!r || ctrl.signal.aborted) return;
        if (!r.ok) { setState({ status: 'failed', message: r.message }); return; }
        if (lastUrl.current) URL.revokeObjectURL(lastUrl.current);
        lastUrl.current = r.value.url;
        setState({ status: 'ready', preview: r.value });
      });
    }, PREVIEW_DELAY_MS);
    return () => { window.clearTimeout(timer); ctrl.abort(); };
  }, [kind, id, design]);
  useEffect(() => () => { if (lastUrl.current) URL.revokeObjectURL(lastUrl.current); }, []);
  return state;
}

export function useThumbnailDesigner(kind: ThumbKind, id: string) {
  const [infoState, setInfoState] = useState<InfoState>({ status: 'loading' });
  const [design, setDesign] = useState<Design | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setInfoState({ status: 'loading' });
    void loadInfo(kind, id).then((r) => {
      if (!live) return;
      if (r.ok) setInfoState({ status: 'ready', info: r.value });
      else setInfoState(r.status === 404 || r.status === 400 ? { status: 'missing' } : { status: 'failed', error: failureOfStatus(r.status, r.message) });
    });
    return () => { live = false; };
  }, [kind, id, attempt]);
  const info = infoState.status === 'ready' ? infoState.info : null;
  const { picks, retry } = usePicks(kind, id, info);
  // Start from the best pick once it is known (or straight away when there is no picture).
  useEffect(() => {
    if (!info || design) return;
    if (!info.source) { setDesign(startDesign(info, null)); return; }
    if (picks.status === 'ready') setDesign(startDesign(info, picks.list[0]?.t ?? info.source.startSec));
    if (picks.status === 'failed') setDesign(startDesign(info, info.source.startSec));
  }, [info, picks, design]);
  const preview = usePreview(kind, id, design);
  const change = useCallback((patch: Partial<Design>) => setDesign((d) => (d ? { ...d, ...patch } : d)), []);
  const pick = useCallback((t: number | null) => setDesign((d) => (d ? { ...d, t } : d)), []);
  return { infoState, info, picks, retryPicks: retry, design, change, pick, preview, reload: () => setAttempt((a) => a + 1) };
}
